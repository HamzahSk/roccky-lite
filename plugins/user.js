// commands: afk, chargeenergy, charge, claim, daftar, limit, leaderboard, transferlimit, tflimit, wame, commands, credits, script, thanksto, sc, listbanned, listtoxic, owner, premium, rental, prem, rent, disk, ram, server, run, command, allmenu
// category: user
// description: afk/claim/limit/leaderboard/daftar, info bot, allmenu per kategori
// hooks: message
// Port user-info/* + other/* + menu allmenu/command roccky_bot ke lite.
// Field user tambahan di doc db bebas (tanpa ubah lib/db.js): energy,
// energyDate, lastCharge, lastClaim, city, birthDate, interest, note,
// registeredAt. Energi reset harian lazy (Asia/Pontianak) saat command
// ini/quiz menyentuhnya — tanpa timer. Leaderboard/listbanned membaca
// mirror SQLite lokal lewat ctx.state.sqlite (db lite belum punya API
// list-users; mirror dual-write yang sama dipakai db.listPremium),
// query bounded LIMIT + fallback aman bila handle tidak ada.
// Hook onMessage: notif AFK saat user AFK di-mention + jawaban form
// daftar teks polos. Host default hanya memanggil hook untuk pesan
// grup mirip-link; aktif penuh dengan features.hooksAllMessages=true.
// Jalur command (.daftar <jawaban> bertahap) selalu jalan termasuk
// private chat, karena hook memang tidak pernah dipanggil di private.
import { statfsSync } from 'node:fs';
import { arch, cpus, freemem, platform, release, totalmem, uptime as osUptime } from 'node:os';

const CLAIM_COOLDOWN_MS = 2 * 60 * 60 * 1000; // sumber: 2 jam
const CHARGE_AMOUNT = 15;
const CHARGE_COST = 3;
const CHARGE_COOLDOWN_MS = 5 * 60 * 1000;
const DAFTAR_TTL_MS = 10 * 60 * 1000;
const RENTAL_PACKAGES = [['7 hari', 'Rp 10.000'], ['14 hari', 'Rp 20.000'], ['28 hari', 'Rp 25.000']];
const PREMIUM_PACKAGES = ['7 hari', '30 hari', '90 hari', 'Permanen'];
// Default kata terlarang dari lib/constants.js roccky_bot (dedup);
// owner bisa override lewat settings.forbiddenWords (array string).
const DEFAULT_TOXIC = ['ajg', 'ajig', 'anjas', 'anjg', 'anjim', 'anjrot', 'anying', 'autis', 'bacod', 'bacot', 'bagong', 'bajingan', 'bangsad', 'bangsat', 'bastard', 'bego', 'bgsd', 'biadab', 'biadap', 'bitch', 'bngst', 'bodoh', 'bokep', 'cocote', 'coli', 'colmek', 'comli', 'dajjal', 'dancok', 'dongo', 'fuck', 'gelay', 'goblog', 'goblok', 'guoblog', 'guoblok', 'henceut', 'idiot', 'itil', 'jamet', 'jancok', 'jembut', 'jingan', 'kafir', 'kanjut', 'kanyut', 'keparat', 'kntl', 'kontol', 'loli', 'lont', 'lonte', 'meki', 'memek', 'ngentod', 'ngentot', 'ngewe', 'ngocok', 'ngtd', 'njeng', 'njing', 'njinx', 'oppai', 'pantek', 'peler', 'pepek', 'pilat', 'pler', 'pornhub', 'pucek', 'puki', 'pukimak', 'redhub', 'sange', 'setan', 'silit', 'telaso', 'tempek', 'tete', 'titit', 'tobrut', 'toket', 'tolol', 'tomlol', 'tytyd', 'xnxx'];

const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const me = (ctx) => ctx.senderAlt || ctx.sender || ctx.jid;
const todayKey = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Pontianak' }).format(new Date());
const energyOf = (u) => (u.energy == null || u.energyDate !== todayKey()
  ? 100 : Math.max(0, Math.min(100, Number(u.energy) || 0)));
const levelFromXp = (xp) => 1 + Math.floor(Math.sqrt(Math.max(0, Number(xp) || 0) / 100));
const isPremium = (ctx, u) => Boolean(ctx.isOwner)
  || (ctx.events?.isPremiumUser ? ctx.events.isPremiumUser(u) : Boolean(u.premium || u.premiumUntil > Date.now()));
const capacityOf = (ctx, u) => (isPremium(ctx, u) ? 100 : 20);
const fmtDur = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} dtk`;
  if (s < 3600) return `${Math.floor(s / 60)} mnt`;
  if (s < 86400) return `${Math.floor(s / 3600)} jam ${Math.floor((s % 3600) / 60)} mnt`;
  return `${Math.floor(s / 86400)} hari ${Math.floor((s % 86400) / 3600)} jam`;
};
const fmtBytes = (n) => {
  if (!Number.isFinite(n)) return '-';
  if (n >= 1073741824) return `${(n / 1073741824).toFixed(2)} GB`;
  if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
  return `${Math.round(n / 1024)} KB`;
};

// Baca mirror SQLite lokal (bounded). Semua kegagalan -> null, pemanggil
// wajib punya fallback; tidak pernah menulis lewat jalur ini.
function sqlDocs(ctx, sql, params = []) {
  try {
    const sqlite = ctx.state?.sqlite;
    if (!sqlite?.query) return null;
    return sqlite.query(sql).all(...params).map((r) => JSON.parse(r.doc));
  } catch { return null; }
}
function sqlScalar(ctx, sql, params = []) {
  try {
    const sqlite = ctx.state?.sqlite;
    if (!sqlite?.query) return null;
    const row = sqlite.query(sql).get(...params);
    return row ? Object.values(row)[0] : null;
  } catch { return null; }
}

// --- AFK ---------------------------------------------------------------
const afkIndex = (ctx) => ctx.state.get('afk:index', {}) || {};
async function setAfk(ctx, id, reason) {
  const index = afkIndex(ctx);
  index[id] = { reason, at: Date.now() };
  const keys = Object.keys(index);
  if (keys.length > 200) { // cap: buang yang paling lama
    keys.sort((a, b) => index[a].at - index[b].at)
      .slice(0, keys.length - 200).forEach((k) => delete index[k]);
  }
  ctx.state.set('afk:index', index);
  await ctx.db.users.upsert(id, { afk: Date.now(), afkReason: reason });
}
async function clearAfk(ctx, id, { notify = true } = {}) {
  const index = afkIndex(ctx);
  const entry = index[id];
  if (!entry) return false;
  delete index[id];
  ctx.state.set('afk:index', index);
  await ctx.db.users.upsert(id, { afk: -1, afkReason: '' }).catch(() => {});
  if (notify) {
    await ctx.client.message.send(ctx.jid,
      `👋 @${numOf(id)} sudah kembali (AFK ${fmtDur(Date.now() - entry.at)}${entry.reason ? `: ${entry.reason}` : ''}).`,
      { mentions: [id] }).catch(() => {});
  }
  return true;
}

// --- Daftar (form teks bertahap via state) -----------------------------
const DAFTAR_STEPS = [
  ['name', 'Nama lengkap kamu?', (v) => (v.length >= 2 && v.length <= 50 ? '' : 'Nama 2–50 karakter ya.')],
  ['city', 'Kota domisili?', (v) => (v.length >= 2 && v.length <= 50 ? '' : 'Kota 2–50 karakter ya.')],
  ['birthDate', 'Tanggal lahir? Format YYYY-MM-DD (contoh 2000-01-31)', (v) => {
    const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return 'Format tanggal harus YYYY-MM-DD.';
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return 'Tanggalnya tidak valid.';
    const age = (Date.now() - d.getTime()) / (365.25 * 86400000);
    return age >= 5 && age <= 120 ? '' : 'Umur dari tanggal itu di luar 5–120 tahun.';
  }],
  ['interest', 'Minat / hobi utama?', (v) => (v.length >= 2 && v.length <= 50 ? '' : 'Minat 2–50 karakter ya.')],
  ['note', 'Catatan tambahan? (ketik - kalau kosong)', (v) => (v.length <= 200 ? '' : 'Catatan maks 200 karakter.')],
];
const daftarKey = (ctx) => `daftar:${ctx.jid}:${me(ctx)}`;

async function saveDaftar(ctx, data) {
  const id = me(ctx);
  const record = { ...data, note: data.note === '-' ? '' : data.note, sender: id, at: Date.now() };
  await ctx.db.users.upsert(id, {
    registered: true, name: record.name, city: record.city,
    birthDate: record.birthDate, interest: record.interest,
    note: record.note, registeredAt: record.at,
  });
  const list = await ctx.db.settings.get('registrations', []);
  const next = [...(Array.isArray(list) ? list : []), record].slice(-100);
  await ctx.db.settings.set('registrations', next);
  ctx.state.del(daftarKey(ctx));
  await ctx.client.message.send(ctx.jid, [
    '✅ *Pendaftaran diterima!*',
    `• Nama: *${record.name}*`,
    `• Kota: ${record.city}`,
    `• Tanggal lahir: ${record.birthDate}`,
    `• Minat: ${record.interest}`,
    record.note ? `• Catatan: ${record.note}` : null,
    'Data tersimpan di bot. Owner bisa melihatnya dengan .daftar list.',
  ].filter(Boolean).join('\n'));
}

// Satu langkah form; return true bila teks dikonsumsi form.
async function daftarStep(ctx, rawText) {
  const key = daftarKey(ctx);
  const session = ctx.state.get(key);
  if (!session) return false;
  const send = (t) => ctx.client.message.send(ctx.jid, t);
  if (session.exp < Date.now()) {
    ctx.state.del(key);
    await send(`⌛ Form daftar kedaluwarsa. Mulai lagi: ${ctx.prefix}daftar`);
    return true;
  }
  const value = String(rawText || '').trim();
  if (value.toLowerCase() === 'batal') {
    ctx.state.del(key);
    await send('❌ Pendaftaran dibatalkan.');
    return true;
  }
  const [field, , validate] = DAFTAR_STEPS[session.step];
  const problem = validate(value);
  if (problem) {
    await send(`⚠️ ${problem}\n${DAFTAR_STEPS[session.step][1]}`);
    return true;
  }
  session.data[field] = value;
  session.step += 1;
  session.exp = Date.now() + DAFTAR_TTL_MS;
  if (session.step >= DAFTAR_STEPS.length) {
    await saveDaftar(ctx, session.data);
    return true;
  }
  ctx.state.set(key, session);
  await send(`📝 Langkah ${session.step + 1}/${DAFTAR_STEPS.length}: ${DAFTAR_STEPS[session.step][1]}\nJawab: ${ctx.prefix}daftar <jawaban> • batal: ${ctx.prefix}daftar batal`);
  return true;
}

// --- Menu dari registry --------------------------------------------------
function groupedCommands(ctx) {
  const byCategory = new Map();
  for (const entry of ctx.registry?.entries || []) {
    const cat = entry.category || 'lainnya';
    if (!byCategory.has(cat)) byCategory.set(cat, { names: new Set(), entries: [] });
    const group = byCategory.get(cat);
    group.entries.push(entry);
    for (const name of entry.commands) group.names.add(name);
  }
  return new Map([...byCategory.entries()].sort(([a], [b]) => a.localeCompare(b)));
}
const totalCommands = (grouped) => new Set(
  [...grouped.values()].flatMap((g) => [...g.names])).size;

async function sendAllmenu(ctx, categoryArg) {
  const { client, jid, prefix } = ctx;
  const send = (t) => client.message.send(jid, t);
  const grouped = groupedCommands(ctx);
  const wanted = String(categoryArg || '').trim().toLowerCase();
  if (wanted) {
    const group = grouped.get(wanted);
    if (!group) {
      await send(`❌ Kategori *${wanted}* tidak ada. Kategori: ${[...grouped.keys()].join(', ')}\nLihat semua: ${prefix}allmenu`);
      return;
    }
    const lines = group.entries.map((e) => `• ${e.commands.map((c) => prefix + c).join(' / ')}${e.description ? ` — ${e.description}` : ''}`);
    await send(`📁 *${wanted.toUpperCase()}* (${group.names.size} command)\n\n${lines.join('\n')}`);
    return;
  }
  const sections = [...grouped.entries()].map(([cat, g]) => (
    `📁 *${cat.toUpperCase()}* (${g.names.size})\n${[...g.names].sort().map((c) => prefix + c).join('  ')}`));
  const header = `🤖 *roccky-lite — semua command* (${totalCommands(grouped)} command, ${grouped.size} kategori)\nDetail per kategori: ${prefix}allmenu <kategori>\n`;
  // Pecah per kategori agar pesan tidak raksasa saat fitur bertambah.
  let chunk = header;
  for (const section of sections) {
    if (chunk.length + section.length + 2 > 3000 && chunk !== header) {
      await send(chunk.trim());
      chunk = '';
    }
    chunk += `\n${section}\n`;
  }
  if (chunk.trim()) await send(chunk.trim());
}

export default {
  commands: ['afk', 'chargeenergy', 'charge', 'claim', 'daftar', 'limit', 'leaderboard',
    'transferlimit', 'tflimit', 'wame', 'commands', 'credits', 'script', 'thanksto', 'sc',
    'listbanned', 'listtoxic', 'owner', 'premium', 'rental', 'prem', 'rent',
    'disk', 'ram', 'server', 'run', 'command', 'allmenu'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri).
    if (command !== 'afk') await clearAfk(ctx, id).catch(() => {});

    if (command === 'afk') {
      if (['off', 'batal', 'clear'].includes(text.toLowerCase())) {
        const was = await clearAfk(ctx, id, { notify: false });
        await send(was ? '👋 AFK dimatikan, selamat datang kembali!' : 'Kamu sedang tidak AFK.');
        return;
      }
      if (/https?:\/\/|www\.|chat\.whatsapp\.com/i.test(text)) {
        await send('❌ Alasan AFK tidak boleh berisi link.');
        return;
      }
      const reason = text.slice(0, 200);
      await setAfk(ctx, id, reason);
      await send(`🏷️ @${numOf(id)} sekarang AFK${reason ? `: ${reason}` : ''}.`, { mentions: [id] });
      return;
    }

    if (command === 'chargeenergy' || command === 'charge') {
      const u = await ctx.db.users.get(id);
      const energy = energyOf(u);
      if (energy >= 100) {
        await send('🔋 Energi sudah penuh (100/100), tidak perlu charge.');
        return;
      }
      const cooldownLeft = CHARGE_COOLDOWN_MS - (Date.now() - (u.lastCharge || 0));
      if (u.lastCharge && cooldownLeft > 0) {
        await send(`⏰ Bisa charge lagi dalam ${fmtDur(cooldownLeft)}. Energi sekarang ${energy}/100.`);
        return;
      }
      const cost = ctx.isOwner ? 0 : CHARGE_COST;
      if ((Number(u.limit) || 0) < cost) {
        await send(`❌ Charge butuh ${cost} limit, saldo kamu ${u.limit}. Klaim: ${prefix}claim`);
        return;
      }
      const next = Math.min(100, energy + CHARGE_AMOUNT);
      if (cost) await ctx.db.users.inc(id, 'limit', -cost);
      await ctx.db.users.upsert(id, { energy: next, energyDate: todayKey(), lastCharge: Date.now() });
      await send(`✨ Energi +${next - energy} → *${next}/100*${cost ? ` • limit -${cost} (sisa ${(Number(u.limit) || 0) - cost})` : ''}.`);
      return;
    }

    if (command === 'claim') {
      const u = await ctx.db.users.get(id);
      const capacity = capacityOf(ctx, u);
      const cooldownLeft = CLAIM_COOLDOWN_MS - (Date.now() - (u.lastClaim || 0));
      if (u.lastClaim && cooldownLeft > 0) {
        await send(`⏰ Kamu bisa klaim lagi dalam ${fmtDur(cooldownLeft)}. Saldo limit: ${u.limit}/${capacity}.`);
        return;
      }
      if ((Number(u.limit) || 0) >= capacity) {
        await send(`💭 Saldo limit sudah mencapai jatahmu (${u.limit}/${capacity}). Pakai dulu ya, atau naikkan jatah lewat premium: ${prefix}premium`);
        return;
      }
      const reward = Math.min(capacity - u.limit, Math.max(1, Math.floor(capacity * 0.2)));
      const after = await ctx.db.users.inc(id, 'limit', reward);
      await ctx.db.users.upsert(id, { lastClaim: Date.now() });
      await send(`🎁 Kamu mendapat +${reward} limit!\nSaldo: ${after.limit}/${capacity}. Klaim kembali setiap 2 jam.`);
      return;
    }

    if (command === 'daftar') {
      const lower = text.toLowerCase();
      if (lower === 'list') {
        if (!ctx.isOwner) { await send('⚠️ Perintah ini hanya untuk owner.'); return; }
        const list = await ctx.db.settings.get('registrations', []);
        const regs = Array.isArray(list) ? list : [];
        if (!regs.length) { await send('Belum ada pendaftaran masuk.'); return; }
        const lines = regs.slice(-20).reverse().map((r, i) => (
          `${i + 1}. *${r.name}* — ${r.city}, minat ${r.interest}${r.note ? `\n   Catatan: ${r.note}` : ''}`));
        await send(`📋 *Pendaftaran terakhir* (${regs.length} total)\n\n${lines.join('\n')}`);
        return;
      }
      if (text.includes('|')) { // one-shot: Nama|Kota|YYYY-MM-DD|Minat|Catatan
        const parts = text.split('|').map((p) => p.trim());
        const data = {};
        for (let i = 0; i < DAFTAR_STEPS.length; i += 1) {
          const [field, , validate] = DAFTAR_STEPS[i];
          const value = parts[i] || (field === 'note' ? '-' : '');
          const problem = validate(value);
          if (problem) {
            await send(`⚠️ Pendaftaran ditolak: ${problem}\nFormat: ${prefix}daftar Nama|Kota|2000-01-31|Minat|Catatan`);
            return;
          }
          data[field] = value;
        }
        await saveDaftar(ctx, data);
        return;
      }
      const session = ctx.state.get(daftarKey(ctx));
      if (session && lower !== 'ulang') {
        if (!text) {
          const [field, question] = DAFTAR_STEPS[session.step] || [];
          await send(field
            ? `📝 Form daftar berjalan, langkah ${session.step + 1}/${DAFTAR_STEPS.length}: ${question}\nJawab: ${prefix}daftar <jawaban> • batal: ${prefix}daftar batal`
            : `Mulai form: ${prefix}daftar`);
          return;
        }
        await daftarStep(ctx, text);
        return;
      }
      const u = await ctx.db.users.get(id);
      if (u.registered && lower !== 'ulang') {
        await send([
          '✅ Kamu sudah terdaftar:',
          `• Nama: *${u.name || '-'}* • Kota: ${u.city || '-'}`,
          `• Tanggal lahir: ${u.birthDate || '-'} • Minat: ${u.interest || '-'}`,
          `Daftar ulang: ${prefix}daftar ulang`,
        ].join('\n'));
        return;
      }
      ctx.state.set(daftarKey(ctx), { step: 0, data: {}, exp: Date.now() + DAFTAR_TTL_MS });
      await send(`📝 *Form pendaftaran* (${DAFTAR_STEPS.length} langkah, berlaku 10 menit)\nLangkah 1/${DAFTAR_STEPS.length}: ${DAFTAR_STEPS[0][1]}\nJawab: ${prefix}daftar <jawaban> • batal: ${prefix}daftar batal\nAtau sekali jalan: ${prefix}daftar Nama|Kota|2000-01-31|Minat|Catatan`);
      return;
    }

    if (command === 'limit') {
      const u = await ctx.db.users.get(id);
      const level = levelFromXp(u.xp);
      const rank = sqlScalar(ctx,
        "SELECT COUNT(*) + 1 FROM users WHERE COALESCE(json_extract(doc, '$.xp'), 0) > ?",
        [Number(u.xp) || 0]);
      const total = sqlScalar(ctx, 'SELECT COUNT(*) FROM users');
      await send([
        `👤 *Limit* ${u.name ? `— ${u.name}` : `@${numOf(id)}`}`,
        `🎟️ Limit: *${u.limit}/${capacityOf(ctx, u)}*${isPremium(ctx, u) ? ' (premium/owner)' : ''} • 🔋 Energi: ${energyOf(u)}/100`,
        `✨ XP ${u.xp} • Level ${level} (level berikutnya di ${100 * level * level} XP)`,
        rank && total ? `🏆 Peringkat XP: ${rank} dari ${total} pengguna` : null,
        `Klaim limit: ${prefix}claim • Isi energi: ${prefix}chargeenergy • Papan peringkat: ${prefix}leaderboard`,
      ].filter(Boolean).join('\n'), { mentions: [id] });
      return;
    }

    if (command === 'leaderboard') {
      let rows = sqlDocs(ctx,
        "SELECT doc FROM users ORDER BY COALESCE(json_extract(doc, '$.xp'), 0) DESC, COALESCE(json_extract(doc, '$.limit'), 0) DESC LIMIT 10");
      if (!rows?.length) rows = [await ctx.db.users.get(id)];
      const medals = ['🥇', '🥈', '🥉'];
      const lines = rows.map((u, i) => (
        `${medals[i] || `${i + 1}.`} ${u.name || `@${numOf(u.id)}`} — ✨ ${u.xp || 0} XP • Lv ${levelFromXp(u.xp)} • 🎟️ ${u.limit ?? 0}`));
      await send(`🏆 *LEADERBOARD* (top ${rows.length} XP)\n\n${lines.join('\n')}\n\nPosisi kamu: ${prefix}limit`,
        { mentions: rows.map((u) => u.id).filter((x) => String(x).includes('@')) });
      return;
    }

    if (command === 'transferlimit' || command === 'tflimit') {
      const { id: target, rest } = ctx.events.resolveTarget(ctx);
      const amountToken = String(rest || '').split(/\s+/).find((t) => /^\d+$/.test(t));
      const amount = amountToken ? Number(amountToken) : NaN;
      if (!target || !Number.isSafeInteger(amount) || amount <= 0 || amount > 10000) {
        await send(`👉 Pakai ${prefix}transferlimit @pengguna <jumlah>, ${prefix}transferlimit 628xxx <jumlah>, atau balas pesan target dengan ${prefix}transferlimit <jumlah>. Penerima harus sudah pernah memakai bot.`);
        return;
      }
      if (numOf(target) === numOf(id)) { await send('❌ Tidak bisa mengirim limit ke diri sendiri.'); return; }
      const exists = sqlScalar(ctx, 'SELECT COUNT(*) FROM users WHERE id = ?', [target]);
      if (exists === 0) {
        await send('❌ Penerima belum pernah memakai bot, transfer dibatalkan (limit tidak terpotong).');
        return;
      }
      const u = await ctx.db.users.get(id);
      if ((Number(u.limit) || 0) < amount) {
        await send(`❌ Saldo limit kamu ${u.limit}, tidak cukup untuk transfer ${amount}.`);
        return;
      }
      // Dua inc berurutan; antrean per chat membuat balapan sangat kecil,
      // tapi transfer bersamaan dari chat berbeda tetap mungkin — dicatat.
      const after = await ctx.db.users.inc(id, 'limit', -amount);
      await ctx.db.users.inc(target, 'limit', amount);
      await send(`✅ Berhasil mentransfer ${amount} limit ke @${numOf(target)}.\nSisa limit kamu: ${after.limit}.`,
        { mentions: [target] });
      return;
    }

    if (command === 'wame') {
      const { id: target, rest } = ctx.events.resolveTarget(ctx);
      const who = target || id;
      const message = String(rest || '').replace(/^@\d+\s*/, '').trim() || 'Hello!';
      await send(`https://wa.me/${numOf(who)}?text=${encodeURIComponent(message)}`);
      return;
    }

    if (command === 'commands') {
      const grouped = groupedCommands(ctx);
      const lines = [...grouped.entries()].map(([cat, g]) => `📁 ${cat}: ${g.names.size} command`);
      await send(`📏 *COMMANDS* — total ${totalCommands(grouped)} command\n\n${lines.join('\n')}\n\nSemua nama: ${prefix}allmenu • per kategori: ${prefix}command`);
      return;
    }

    if (command === 'command') {
      if (text) { await sendAllmenu(ctx, text); return; }
      const grouped = groupedCommands(ctx);
      const fallback = [...grouped.entries()]
        .map(([cat, g]) => `• ${cat} (${g.names.size}) — ${prefix}allmenu ${cat}`).join('\n');
      const body = `🤖 *roccky-lite* — ${totalCommands(grouped)} command dalam ${grouped.size} kategori.\nPilih kategori:\n${fallback}\nSemua sekaligus: ${prefix}allmenu`;
      if (ui.sendList) {
        await ui.sendList(client, jid, {
          text: body, footer: 'roccky-lite', buttonTitle: 'Pilih kategori',
          sections: [{
            title: 'Kategori',
            rows: [...grouped.entries()].map(([cat, g]) => ({
              title: cat, description: `${g.names.size} command`, id: `${prefix}allmenu ${cat}`,
            })),
          }],
        });
      } else await send(body);
      return;
    }

    if (command === 'allmenu') { await sendAllmenu(ctx, text); return; }

    if (['credits', 'script', 'thanksto', 'sc'].includes(command)) {
      const donate = await ctx.db.settings.get('donateUrl', '');
      await send([
        '👤 *CREDITS*',
        'itsliaaa — Project Maintainer & Creator (roccky_bot)',
        '',
        '🌐 *THIRD-PARTY SERVICES*',
        'rynn-k — Nekolabs API • elrayyxml — Nexray API • faa — Faa API',
        'Deline Clarissa — Deline API • ZenzzXD — Zennz API',
        '',
        '🧩 *SOURCE CODE*',
        'roccky-lite: https://github.com/HamzahSk/roccky-lite',
        'roccky_bot (asal fitur): https://github.com/HamzahSk/roccky_bot#readme',
        donate ? `\n💰 Donate: ${donate}` : null,
      ].filter(Boolean).join('\n'));
      return;
    }

    if (command === 'listbanned') {
      const rows = sqlDocs(ctx,
        "SELECT doc FROM users WHERE json_extract(doc, '$.banned') = 1 LIMIT 50");
      if (!rows?.length) { await send('🚫 Belum ada user yang dibanned.'); return; }
      await send(`🚫 *BANNED LIST* (${rows.length})\n${rows.map((u) => `• @${numOf(u.id)}${u.name ? ` (${u.name})` : ''}`).join('\n')}`,
        { mentions: rows.map((u) => u.id) });
      return;
    }

    if (command === 'listtoxic') {
      const custom = await ctx.db.settings.get('forbiddenWords', null);
      const words = Array.isArray(custom) && custom.length ? custom : DEFAULT_TOXIC;
      await send(`🗣️ *TOXIC LIST* (${words.length} kata)\n${words.join(', ')}`);
      return;
    }

    if (command === 'owner') {
      const owner = ctx.config?.owner;
      await send(owner
        ? `👑 *Owner roccky-lite*\nChat langsung: https://wa.me/${owner}\nSampaikan pertanyaanmu dengan sopan ya.`
        : '👑 Owner belum diset di config bot (env OWNER_NUMBER).');
      return;
    }

    if (command === 'premium' || command === 'prem') {
      const info = await ctx.db.settings.get('premInfo', '');
      const body = [
        '⭐ *PREMIUM roccky-lite*',
        `Paket: ${PREMIUM_PACKAGES.join(' • ')}`,
        info || 'Harga tiap paket tanya langsung ke owner ya (belum diatur di bot).',
        'Keuntungan: jatah limit jauh lebih besar, fitur premium, prioritas antrean.',
        `Beli: ${prefix}buyprem (pilih paket → chat owner → diaktifkan manual) • Sewa grup: ${prefix}rental`,
      ].join('\n');
      if (ui.sendButtons) {
        await ui.sendButtons(client, jid, {
          text: body, footer: 'roccky-lite',
          buttons: [
            { text: '⭐ Beli premium', id: `${prefix}buyprem` },
            { text: '👑 Owner', id: `${prefix}owner` },
            { text: '🏡 Rental', id: `${prefix}rental` },
          ],
        });
      } else await send(body);
      return;
    }

    if (command === 'rental' || command === 'rent') {
      const body = [
        '🏡 *RENTAL — sewa bot ke grup*',
        ...RENTAL_PACKAGES.map(([d, p]) => `• ${d}: ${p}`),
        'Harga konfirmasi ke owner sebelum bayar (bisa berubah).',
        `Order: ${prefix}owner • Premium pribadi: ${prefix}premium`,
      ].join('\n');
      if (ui.sendButtons) {
        await ui.sendButtons(client, jid, {
          text: body, footer: 'roccky-lite',
          buttons: [
            { text: '👑 Owner', id: `${prefix}owner` },
            { text: '⭐ Premium', id: `${prefix}premium` },
          ],
        });
      } else await send(body);
      return;
    }

    if (command === 'run') {
      // Info runtime aman — BUKAN eval/shell (sumber pun hanya uptime).
      const mem = process.memoryUsage();
      await send([
        `🕒 *Runtime*: ${fmtDur(process.uptime() * 1000)}`,
        `⚙️ Bun ${typeof Bun !== 'undefined' ? Bun.version : process.version} • RSS ${fmtBytes(mem.rss)} • heap ${fmtBytes(mem.heapUsed)}/${fmtBytes(mem.heapTotal)}`,
        `📚 Command terdaftar: ${ctx.registry?.size ?? '-'} • plugin termuat ${ctx.registry?.loadedCount?.() ?? '-'}/${ctx.registry?.entries?.length ?? '-'}`,
      ].join('\n'));
      return;
    }

    if (['disk', 'ram', 'server'].includes(command)) {
      // Detail host khusus owner, sama seperti other/test.js sumber.
      if (!ctx.isOwner) { await send('🔒 Command ini khusus owner.'); return; }
      const mem = process.memoryUsage();
      if (command === 'ram') {
        await send(`💾 *RAM*: proses RSS ${fmtBytes(mem.rss)} • heap ${fmtBytes(mem.heapUsed)}/${fmtBytes(mem.heapTotal)} • sistem bebas ${fmtBytes(freemem())}/${fmtBytes(totalmem())}`);
        return;
      }
      let diskLine = '🗂️ *Disk*: tidak terbaca';
      try {
        const st = statfsSync(process.cwd());
        const total = st.blocks * st.bsize;
        const free = st.bavail * st.bsize;
        diskLine = `🗂️ *Disk*: terpakai ${fmtBytes(total - free)} / ${fmtBytes(total)} (bebas ${fmtBytes(free)})`;
      } catch { /* tetap jujur di atas */ }
      if (command === 'disk') { await send(diskLine); return; }
      const cpu = cpus();
      await send([
        '🗄️ *SERVER roccky-lite*',
        `OS: ${platform()} ${arch()} ${release()} • uptime sistem ${fmtDur(osUptime() * 1000)}`,
        `CPU: ${cpu[0]?.model || '-'} (${cpu.length} core)`,
        `RAM sistem: terpakai ${fmtBytes(totalmem() - freemem())} / ${fmtBytes(totalmem())}`,
        diskLine,
        `Proses: Bun ${typeof Bun !== 'undefined' ? Bun.version : process.version} • RSS ${fmtBytes(mem.rss)} • heap ${fmtBytes(mem.heapUsed)}/${fmtBytes(mem.heapTotal)} • runtime ${fmtDur(process.uptime() * 1000)}`,
      ].join('\n'));
    }
  },

  // Hook grup: form daftar teks polos, kembali dari AFK, notif mention AFK.
  async onMessage(ctx) {
    const text = String(ctx.text || '').trim();
    if (!text || text.startsWith(ctx.prefix)) return;
    if (await daftarStep(ctx, text).catch(() => false)) return;
    const id = me(ctx);
    const index = afkIndex(ctx);
    if (index[id]) await clearAfk(ctx, id).catch(() => {});
    const mentioned = [...new Set([...(ctx.mentions || []), ctx.quotedSender].filter(Boolean))]
      .filter((m) => index[m] && numOf(m) !== numOf(id)).slice(0, 3);
    for (const target of mentioned) {
      const throttleKey = `afk:notify:${ctx.jid}:${target}`;
      if (Date.now() - (ctx.state.get(throttleKey, 0) || 0) < 60_000) continue;
      ctx.state.set(throttleKey, Date.now());
      const entry = index[target];
      await ctx.client.message.send(ctx.jid,
        `🏷️ @${numOf(target)} sedang AFK sejak ${fmtDur(Date.now() - entry.at)} lalu${entry.reason ? `: ${entry.reason}` : ''}.`,
        { mentions: [target] }).catch(() => {});
    }
  },
};
