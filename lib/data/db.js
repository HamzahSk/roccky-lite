// Database roccky-lite: MongoDB primer (bila URI diset) + SQLite lokal
// selalu jadi mirror/fallback, di file yang sama dengan state kv
// (.auth/state.sqlite, satu koneksi dari lib/state.js).
//
// Kenapa begini untuk panel 562 MB / 35% CPU:
// - Driver `mongodb` di-import LAZY hanya bila URI diset. Tanpa URI,
//   biaya nol (import driver saja terukur ±+30 MB RSS di proses kosong).
// - Tulis dual-write: Mongo + mirror lokal, jadi fallback selalu punya
//   data terbaru. Tulis saat Mongo down ditandai `dirty` di lokal dan
//   di-push saat reconnect — tidak ada data yang hilang diam-diam.
// - Mongo gagal = degraded: operasi dilayani lokal, reconnect dicoba
//   lagi setelah cooldown (dicek saat operasi berikutnya, tanpa
//   interval yang membakar CPU). Bot tetap start walau Mongo mati.
// - Pool kecil (max 3, min 0), timeout pendek, index unik `id`.
//
// API plugin (semua async):
//   db.users.get(id) / .upsert(id, patch) / .inc(id, field, n)
//   db.chats.* / db.groups.* sama
//   db.settings.get(key, fallback) / .set(key, value) / .get() = doc global
//   db.mode() -> 'mongo' | 'local' | 'local (mongo degraded)'
//   db.stats() -> { mode, host, counts: {users, chats, groups, settings} }
// get() id baru mengembalikan doc default lengkap (belum tersimpan
// sampai upsert/inc/touch).
import { createState } from './state.js';

const COLLECTIONS = ['users', 'chats', 'groups', 'settings'];

const defaults = {
  users: (id, now) => ({
    id, name: '', premium: false, premiumUntil: 0, limit: 20, xp: 0,
    level: 1, money: 0, banned: false, warn: 0, registered: false,
    afk: -1, afkReason: '', commandCount: 0, limitDate: '', premiumRemindedFor: 0,
    createdAt: now, lastSeen: now,
  }),
  chats: (id, now) => ({
    id, isGroup: id.endsWith('@g.us'), name: '', antilink: false,
    welcome: false, goodbye: false, mute: false, banned: false,
    messageCount: 0, createdAt: now, lastSeen: now,
  }),
  groups: (id, now) => ({
    id, subject: '', desc: '', owner: '', participants: [], admins: [],
    memberCount: 0, antilink: false, welcome: false, goodbye: false,
    mute: false, groupevent: false, welcomeText: '', goodbyeText: '',
    rentUntil: 0, rentBy: '', rentRemindedFor: 0,
    createdAt: now, updatedAt: now,
  }),
  settings: (id, now) => ({
    id, mode: 'public', autoread: false, autotyping: false,
    anticall: true, prefix: '.', premInfo: '', createdAt: now, updatedAt: now,
  }),
};

// Host/db saja untuk log — kredensial URI tidak pernah keluar.
export function maskedMongoTarget(uri, dbName) {
  try {
    const u = new URL(uri);
    return `${u.host}/${dbName || u.pathname.replace(/^\//, '') || 'roccky_lite'}`;
  } catch { return `mongo/${dbName || 'roccky_lite'}`; }
}

export function createDatabase({ home, config = {}, state = null, connectMongo = null } = {}) {
  const ownState = !state;
  const st = state || createState(home);
  const sqlite = st.sqlite;
  const uri = String(config.mongoUri || '');
  const dbName = String(config.mongoDb || 'roccky_lite');
  const timeoutMs = config.mongoTimeoutMs || 4_000;
  const retryMs = config.mongoRetryMs || 60_000;

  // --- lokal (SQLite): id PK + doc JSON + dirty (belum ter-push ke Mongo)
  const local = {};
  for (const name of COLLECTIONS) {
    sqlite.run(`CREATE TABLE IF NOT EXISTS ${name} (
      id TEXT PRIMARY KEY, doc TEXT NOT NULL,
      updated_at INTEGER NOT NULL, dirty INTEGER NOT NULL DEFAULT 1
    ) WITHOUT ROWID`);
    local[name] = {
      get: sqlite.query(`SELECT doc FROM ${name} WHERE id = ?`),
      set: sqlite.query(`INSERT INTO ${name} (id, doc, updated_at, dirty) VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET doc = excluded.doc,
          updated_at = excluded.updated_at, dirty = excluded.dirty`),
      count: sqlite.query(`SELECT COUNT(*) AS n FROM ${name}`),
      dirty: sqlite.query(`SELECT id, doc FROM ${name} WHERE dirty = 1 LIMIT 500`),
      clean: sqlite.query(`UPDATE ${name} SET dirty = 0 WHERE id = ?`),
    };
  }
  const localGet = (name, id) => {
    const row = local[name].get.get(id);
    return row ? JSON.parse(row.doc) : null;
  };
  const localSet = (name, doc, dirty) =>
    local[name].set.run(doc.id, JSON.stringify(doc), Date.now(), dirty ? 1 : 0);
  const complete = (name, id, doc) =>
    ({ ...defaults[name](id, Date.now()), ...(doc || {}), id });

  // Cache doc panas (users/chats/settings) TTL 30 dtk, cap 256:
  // command umum tidak hit Mongo/SQLite tiap pesan. Groups tidak
  // di-cache (participants bisa besar). Tulis lewat proses ini
  // memperbarui cache, jadi tidak basi oleh tulisan sendiri.
  const CACHE_TTL_MS = 30_000;
  const CACHE_MAX = 256;
  const cache = new Map(); // `${name}:${id}` -> { doc, exp }
  const cacheGet = (name, id) => {
    if (name === 'groups') return null;
    const hit = cache.get(`${name}:${id}`);
    if (!hit) return null;
    if (hit.exp < Date.now()) { cache.delete(`${name}:${id}`); return null; }
    return structuredClone(hit.doc);
  };
  const cacheSet = (name, doc) => {
    if (name === 'groups' || !doc?.id) return;
    const key = `${name}:${doc.id}`;
    if (cache.size >= CACHE_MAX && !cache.has(key)) cache.delete(cache.keys().next().value);
    cache.set(key, { doc: structuredClone(doc), exp: Date.now() + CACHE_TTL_MS });
  };

  // --- Mongo (lazy) ------------------------------------------------------
  let mongo = null; // { collection(name), close() }
  let healthy = false;
  let connecting = null;
  let retryAt = 0;

  const sanitize = (msg) => String(msg || '')
    .replaceAll(uri, '<mongo-uri>')
    .replace(/mongodb(\+srv)?:\/\/[^\s'"]+/g, '<mongo-uri>')
    .slice(0, 200);

  function markDegraded(error) {
    if (healthy) console.error(`[lite] database: mongo gagal (${sanitize(error?.message)}), fallback lokal`);
    healthy = false;
    retryAt = Date.now() + retryMs;
  }

  async function defaultConnect() {
    const { MongoClient } = await import('mongodb'); // lazy: nol biaya tanpa URI
    const client = new MongoClient(uri, {
      // Tuning ringan panel 562 MB/35% CPU: pool mungil, koneksi idle
      // ditutup, heartbeat jarang, timeout pendek, kompresor zlib
      // bawaan (zstd butuh native dep opsional — tidak dipasang; driver
      // menerima opsinya dan jatuh ke zlib).
      serverSelectionTimeoutMS: timeoutMs,
      connectTimeoutMS: timeoutMs,
      socketTimeoutMS: 10_000,
      maxPoolSize: 3,
      minPoolSize: 0,
      maxIdleTimeMS: 60_000,
      heartbeatFrequencyMS: 30_000,
      compressors: ['zstd', 'zlib'],
      retryWrites: true,
      writeConcern: { w: 1 }, // bukan majority: tulis bot non-kritis
      readPreference: 'primaryPreferred',
    });
    await client.connect();
    const db = client.db(dbName);
    return { collection: (name) => db.collection(name), close: () => client.close() };
  }

  // Push doc lokal yang ditulis saat Mongo down (dirty) sebelum healthy,
  // supaya baca dari Mongo tidak menimpa data fallback yang lebih baru.
  async function pushDirty() {
    for (const name of COLLECTIONS) {
      for (;;) {
        const rows = local[name].dirty.all();
        if (!rows.length) break;
        const ops = rows.map((row) => ({
          updateOne: {
            filter: { id: row.id },
            update: { $set: JSON.parse(row.doc) },
            upsert: true,
          },
        }));
        await mongo.collection(name).bulkWrite(ops, { ordered: false });
        for (const row of rows) local[name].clean.run(row.id);
        if (rows.length < 500) break;
      }
    }
  }

  async function connect() {
    if (!uri || healthy) return healthy;
    if (connecting) return connecting;
    connecting = (async () => {
      try {
        mongo = await (connectMongo ? connectMongo() : defaultConnect());
        for (const name of COLLECTIONS) {
          await mongo.collection(name).createIndex({ id: 1 }, { unique: true });
        }
        // Index tambahan seperlunya saja (tiap index = RAM/disk di Atlas).
        await mongo.collection('users').createIndex({ lastSeen: -1 });
        await mongo.collection('chats').createIndex({ lastSeen: -1 });
        await pushDirty();
        healthy = true;
        console.log(`[lite] database: mongo ${maskedMongoTarget(uri, dbName)} (+ mirror lokal)`);
        return true;
      } catch (error) {
        try { await mongo?.close(); } catch { /* sudah gagal */ }
        mongo = null;
        healthy = false;
        retryAt = Date.now() + retryMs;
        console.error(`[lite] database: mongo tidak terjangkau (${sanitize(error?.message)}), `
          + `jalan lokal, coba lagi ±${Math.round(retryMs / 1000)} dtk`);
        return false;
      } finally { connecting = null; }
    })();
    return connecting;
  }

  // Dipanggil tiap operasi: reconnect di background setelah cooldown,
  // operasi sekarang tetap dilayani lokal (tidak menunggu timeout Mongo).
  function maybeReconnect() {
    if (uri && !healthy && !connecting && Date.now() >= retryAt) {
      connect().catch(() => {});
    }
  }

  async function mongoOp(fn) {
    if (!healthy || !mongo) return { ok: false };
    try { return { ok: true, value: await fn() }; }
    catch (error) { markDegraded(error); return { ok: false }; }
  }

  // Doc existing untuk merge: lokal dulu, kalau kosong tapi Mongo sehat
  // ambil dari Mongo — jangan menimpa field Mongo dengan default.
  async function existingDoc(name, idStr) {
    const mine = localGet(name, idStr);
    if (mine || !healthy) return mine;
    const res = await mongoOp(() => mongo.collection(name).findOne({ id: idStr }));
    if (res.ok && res.value) {
      const { _id, ...doc } = res.value;
      return doc;
    }
    return null;
  }

  function collection(name) {
    return {
      // opts.light: projection tanpa field besar (participants grup)
      // untuk baca ringan; doc hasil tidak di-cache dan tidak di-mirror.
      async get(id, opts = {}) {
        maybeReconnect();
        const idStr = String(id);
        if (!opts.light) {
          const cached = cacheGet(name, idStr);
          if (cached) return cached;
        }
        if (healthy) {
          const projection = opts.light ? { participants: 0, admins: 0 } : undefined;
          const res = await mongoOp(() => mongo.collection(name)
            .findOne({ id: idStr }, projection ? { projection } : undefined));
          if (res.ok && res.value) {
            const { _id, ...doc } = res.value;
            const full = complete(name, idStr, doc);
            if (!opts.light) {
              localSet(name, full, false); // mirror segar untuk fallback
              cacheSet(name, full);
            }
            return full;
          }
          if (res.ok && !res.value) {
            // Mongo kosong tapi lokal punya (mis. data sebelum URI diset):
            // lokal menang dan di-push supaya konsisten.
            const mine = localGet(name, idStr);
            if (mine) {
              const full = complete(name, idStr, mine);
              await mongoOp(() => mongo.collection(name).updateOne(
                { id: idStr }, { $set: full }, { upsert: true }));
              localSet(name, full, !healthy);
              cacheSet(name, full);
              return full;
            }
            return complete(name, idStr, null);
          }
        }
        const full = complete(name, idStr, localGet(name, idStr));
        cacheSet(name, full);
        return full;
      },
      async upsert(id, patch = {}) {
        maybeReconnect();
        const idStr = String(id);
        const now = Date.now();
        const existing = await existingDoc(name, idStr);
        const doc = complete(name, idStr, { ...(existing || {}), ...patch, id: idStr });
        if (existing?.createdAt) doc.createdAt = existing.createdAt;
        doc.updatedAt = now;
        localSet(name, doc, !healthy); // mirror dulu: fallback selalu mutakhir
        if (healthy) {
          const res = await mongoOp(() => mongo.collection(name).updateOne(
            { id: idStr }, { $set: doc }, { upsert: true }));
          if (res.ok) localSet(name, doc, false);
          else localSet(name, doc, true);
        }
        cacheSet(name, doc);
        return doc;
      },
      async inc(id, field, n = 1) {
        maybeReconnect();
        const idStr = String(id);
        const now = Date.now();
        // Lokal sinkron (satu proses) = read-modify-write atomik untuk kita;
        // Mongo pakai $inc atomik di server.
        const existing = await existingDoc(name, idStr);
        const doc = complete(name, idStr, existing);
        doc[field] = (Number(doc[field]) || 0) + n;
        doc.updatedAt = now;
        localSet(name, doc, !healthy);
        if (healthy) {
          const onInsert = { ...defaults[name](idStr, now) };
          delete onInsert[field];
          const res = await mongoOp(() => mongo.collection(name).updateOne(
            { id: idStr },
            { $inc: { [field]: n }, $set: { updatedAt: now }, $setOnInsert: onInsert },
            { upsert: true }));
          if (res.ok) localSet(name, doc, false);
          else localSet(name, doc, true);
        }
        cacheSet(name, doc);
        return doc;
      },
    };
  }

  const users = collection('users');
  const chats = collection('chats');
  const groups = collection('groups');
  const settingsCol = collection('settings');
  const settings = {
    async get(key, fallback) {
      const doc = await settingsCol.get('global');
      if (key === undefined) return doc;
      return doc[key] === undefined ? fallback : doc[key];
    },
    async set(key, value) {
      const doc = await settingsCol.upsert('global', { [key]: value });
      return doc[key];
    },
  };

  // Touch per pesan: host men-throttle 60 dtk/user+chat, di sini
  // increment di-coalesce — digabung di memori dan di-flush berkala
  // (default 3 dtk, timer unref) jadi jalur pesan tidak menunggu tulis
  // Mongo/SQLite. Counter touch bersifat non-kritis: crash dalam
  // jendela flush kehilangan hitungan terakhir, bukan data penting.
  const touchFlushMs = config.touchFlushMs || 3_000;
  const pendingTouch = new Map(); // key -> {kind,id,name,isGroup,msgs,cmds,lastSeen}
  let touchTimer = null;
  function queueTouch(entry) {
    const key = `${entry.kind}:${entry.id}`;
    const prev = pendingTouch.get(key);
    if (prev) {
      prev.msgs += entry.msgs || 0;
      prev.cmds += entry.cmds || 0;
      if (entry.name) prev.name = entry.name;
      prev.lastSeen = entry.lastSeen;
    } else pendingTouch.set(key, entry);
    if (!touchTimer) {
      touchTimer = setTimeout(() => { touchTimer = null; flushTouch().catch(() => {}); }, touchFlushMs);
      touchTimer.unref?.();
    }
  }
  async function flushTouch() {
    if (touchTimer) { clearTimeout(touchTimer); touchTimer = null; }
    if (!pendingTouch.size) return;
    const entries = [...pendingTouch.values()];
    pendingTouch.clear();
    for (const e of entries) {
      try {
        if (e.kind === 'user') {
          const patch = { lastSeen: e.lastSeen };
          if (e.name) patch.name = e.name;
          // Reset limit harian lazy (Asia/Pontianak): dicek saat touch
          // flush saja, tanpa timer tengah malam. Premium tidak direset.
          const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Pontianak' }).format(new Date());
          const cur = await users.get(e.id).catch(() => null);
          if (cur && cur.limitDate !== today) {
            patch.limitDate = today;
            if (!cur.premium) patch.limit = 20;
          }
          await users.upsert(e.id, patch);
          if (e.cmds) await users.inc(e.id, 'commandCount', e.cmds);
        } else {
          await chats.upsert(e.id, { isGroup: e.isGroup, lastSeen: e.lastSeen });
          if (e.msgs) await chats.inc(e.id, 'messageCount', e.msgs);
        }
      } catch { /* touch non-kritis: jangan jatuhkan proses */ }
    }
  }
  function touch({ userId, name = '', chatId, isGroup = false, isCommand = false }) {
    const now = Date.now();
    queueTouch({ kind: 'user', id: String(userId), name, cmds: isCommand ? 1 : 0, lastSeen: now });
    queueTouch({ kind: 'chat', id: String(chatId), isGroup, msgs: 1, lastSeen: now });
  }

  // Expiry scan untuk scheduler events: dari mirror lokal (dual-write
  // menjamin mutakhir untuk satu instance bot), bounded 500, pakai
  // json_extract — tidak ada polling, hanya saat refresh/jadwal ulang.
  const qExpiringUsers = sqlite.query(`SELECT id,
      json_extract(doc, '$.premiumUntil') AS until,
      json_extract(doc, '$.premiumRemindedFor') AS remindedFor
    FROM users WHERE json_extract(doc, '$.premium') = 1
      AND json_extract(doc, '$.premiumUntil') > 0
    ORDER BY until LIMIT 500`);
  const qExpiringGroups = sqlite.query(`SELECT id,
      json_extract(doc, '$.rentUntil') AS until,
      json_extract(doc, '$.rentRemindedFor') AS remindedFor
    FROM groups WHERE json_extract(doc, '$.rentUntil') > 0
    ORDER BY until LIMIT 500`);
  const qPremium = sqlite.query(`SELECT doc FROM users
    WHERE json_extract(doc, '$.premium') = 1
    ORDER BY json_extract(doc, '$.premiumUntil') = 0,
      json_extract(doc, '$.premiumUntil') LIMIT ?`);

  return {
    users, chats, groups, settings, touch, flushTouch,
    async listExpiring() {
      return [
        ...qExpiringUsers.all().map((r) => ({ kind: 'premium', id: r.id, until: r.until, remindedFor: r.remindedFor || 0 })),
        ...qExpiringGroups.all().map((r) => ({ kind: 'rent', id: r.id, until: r.until, remindedFor: r.remindedFor || 0 })),
      ];
    },
    async listPremium(limit = 20) {
      return qPremium.all(Math.min(limit, 100)).map((r) => complete('users', JSON.parse(r.doc).id, JSON.parse(r.doc)));
    },
    // Init tidak pernah throw: Mongo mati = jalan lokal + log jujur.
    async init() {
      if (!uri) {
        console.log('[lite] database: lokal (SQLite .auth/state.sqlite)');
        return 'local';
      }
      await connect();
      return this.mode();
    },
    mode() {
      if (!uri) return 'local';
      return healthy ? 'mongo' : 'local (mongo degraded)';
    },
    host: () => (uri ? maskedMongoTarget(uri, dbName) : ''),
    async stats() {
      maybeReconnect();
      const counts = {};
      for (const name of COLLECTIONS) {
        if (healthy) {
          const res = await mongoOp(() => mongo.collection(name).countDocuments());
          counts[name] = res.ok ? res.value : local[name].count.get().n;
        } else counts[name] = local[name].count.get().n;
      }
      return { mode: this.mode(), host: this.host(), counts };
    },
    async close() {
      await flushTouch().catch(() => {});
      try { await mongo?.close(); } catch { /* tutup saja */ }
      mongo = null;
      healthy = false;
      if (ownState) st.close();
    },
    // Untuk tes: paksa cooldown lewat / lihat status mentah.
    _test: { isHealthy: () => healthy, expireCooldown: () => { retryAt = 0; } },
  };
}
