// commands: adminonly, antibot, antidelete, antiporn, antigroupstatus, antirejoin, antispam, antitagall, antitagstatus, antitoxic, antiwalink, autosticker, labelupdate, sholatreminder
// description: toggle moderasi grup + enforcement (anti-link/toxic/spam/dll, admin)
// hooks: message, group
import { rmSync } from 'node:fs';
import {
  adminPreamble, TOGGLES, toggleOn, setToggle, isAdmin, isPartner,
  addWarn, resetWarn, kickOne, numOf, WARN_MAX,
} from '../../lib/core/group-moderation.js';

const WA_LINK_RE = /(chat\.whatsapp\.com\/|wa\.me\/|api\.whatsapp\.com\/|whatsapp\.com\/channel\/)/i;
const TOXIC = ['ajg', 'anjg', 'anjir', 'anying', 'babi', 'bacot', 'bajingan', 'bangsat', 'bego', 'biadab', 'bitch', 'bodoh', 'bokep', 'dajjal', 'dancok', 'fuck', 'goblok', 'idiot', 'jancok', 'kontol', 'lonte', 'memek', 'ngentot', 'pantek', 'pler', 'puki', 'sange', 'setan', 'tai', 'titit', 'tolol', 'xnxx'];
const TOXIC_RE = new RegExp(`\\b(${TOXIC.join('|')})\\b`, 'i');

// Catatan jujur per toggle: mana enforcement nyata, mana toggle saja.
const TOGGLE_NOTE = {
  adminonly: 'Enforcement sebagian: hanya command plugin admin ini yang dibatasi; command plugin lain butuh gate host.',
  antibot: 'Enforcement terbatas: hanya pengirim berdomain @bot yang ditindak; sinyal bot lain tidak tersedia di event zapo.',
  antidelete: 'Toggle saja: host membuang pesan revoke (tanpa teks) sebelum hook, jadi pesan terhapus belum bisa ditampilkan. Butuh dispatch protocolMessage + cache pesan di host.',
  antiporn: 'Toggle saja: enforcement butuh API key layanan NSFW (belum diset), jadi belum aktif memeriksa gambar.',
  antigroupstatus: 'Enforcement best-effort: status grup yang sampai ke hook akan di-revoke; host sering membuangnya sebelum hook.',
  antirejoin: 'Enforcement nyata untuk user yang di-kick lewat bot (kick/sider/warn 5); yang keluar sendiri tidak tercatat.',
  antispam: 'Enforcement nyata (>5 pesan/10 dtk atau teks >2048) bila features.hooksAllMessages=true di config.json.',
  antitagall: 'Enforcement nyata (mention ≥10 / mention-all) bila features.hooksAllMessages=true di config.json.',
  antitagstatus: 'Enforcement best-effort (mention status/grup terdeteksi di hook) bila features.hooksAllMessages=true.',
  antitoxic: 'Enforcement nyata (daftar kata lokal, warn bertahap) bila features.hooksAllMessages=true di config.json.',
  antiwalink: 'Enforcement nyata dan jalan default (pesan ber-link selalu sampai hook).',
  autosticker: 'Enforcement nyata untuk gambar ber-caption bila features.hooksAllMessages=true; gambar tanpa caption dibuang host sebelum hook.',
  labelupdate: 'Toggle saja: zapo-js tidak punya API label peserta (hanya flag metadata read-only).',
  sholatreminder: 'Pengingat oportunistik: dicek saat ada pesan masuk grup (jadwal Aladhan kota config), bukan timer host.',
};

// State modul kecil & bounded: rate spam, throttle peringatan, cache
// banned, throttle autosticker. Semua dibersihkan saat membesar.
const spamHits = new Map(); // `${jid}|${sender}` -> [ts]
const lastWarnReply = new Map();
const bannedCache = new Map(); // senderNum -> {banned, exp}
const stickerThrottle = new Map();

export default {
  commands: ['adminonly', 'antibot', 'antidelete', 'antiporn', 'antigroupstatus', 'antirejoin', 'antispam', 'antitagall', 'antitagstatus', 'antitoxic', 'antiwalink', 'autosticker', 'labelupdate', 'sholatreminder'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    if (TOGGLES.includes(command)) {
      const lower = arg.toLowerCase();
      if (lower !== 'on' && lower !== 'off') {
        // Sinkronkan dari db bila state belum tahu (mis. state dibersihkan).
        if (ctx.state.get(`${command}:${jid}`, null) === null) {
          const g = await ctx.db.groups.get(jid, { light: true }).catch(() => ({}));
          if (typeof g[command] === 'boolean') ctx.state.set(`${command}:${jid}`, g[command]);
        }
        await send(`${command}: *${toggleOn(ctx, command) ? 'ON' : 'OFF'}* — pakai ${prefix}${command} on/off\n${TOGGLE_NOTE[command]}`);
        return;
      }
      const on = lower === 'on';
      setToggle(ctx, command, on);
      await send(`${on ? '✅' : '⏹️'} ${command} ${on ? 'ON' : 'OFF'} untuk grup ini.${on ? `\n${TOGGLE_NOTE[command]}` : ''}`);
      return;
    }
  },

  // Enforcement moderasi. Hanya dipanggil host untuk pesan grup berteks
  // yang mirip-link / semua pesan bila hooksAllMessages (lihat kepala).
  async onMessage(ctx) {
    const { jid, text } = ctx;
    if (!jid.endsWith('@g.us') || ctx.isOwner) return;
    const senderJid = ctx.senderAlt || ctx.sender;
    const senderNum = numOf(senderJid);

    const on = (name) => toggleOn(ctx, name, jid);
    const anyMod = TOGGLES.some((t) => on(t)) || true; // ban dicek selalu
    if (!anyMod) return;

    const revoke = () => ctx.client.message.send(jid,
      { type: 'revoke', target: ctx.event.key }).catch(() => {});
    const warnReply = async (msg) => {
      const key = `${jid}|${senderNum}`;
      const now = Date.now();
      if (now - (lastWarnReply.get(key) || 0) < 30_000) return;
      lastWarnReply.set(key, now);
      if (lastWarnReply.size > 256) lastWarnReply.clear();
      await ctx.client.message.send(jid, msg, { mentions: [senderJid] }).catch(() => {});
    };
    // Admin bebas moderasi: metadata hanya diambil saat ada pelanggaran.
    let adminCache = null;
    const senderIsAdmin = async () => {
      if (adminCache === null) adminCache = await isAdmin(ctx).catch(() => false);
      return adminCache;
    };
    const punish = async (kind, label) => {
      if (await senderIsAdmin()) return false;
      if (await isPartner(ctx, senderJid)) return false;
      await revoke();
      const point = await addWarn(ctx, senderJid, kind).catch(() => 0);
      if (point >= WARN_MAX) {
        await resetWarn(ctx, senderJid).catch(() => {});
        const ok = await kickOne(ctx, senderJid).catch(() => false);
        await warnReply(`⛔ @${senderNum} ${label} — warn ${WARN_MAX}/${WARN_MAX}, ${ok ? 'dikeluarkan.' : 'gagal dikeluarkan (bot bukan admin?).'}`);
      } else {
        await warnReply(`⚠️ @${senderNum} ${label} tidak diizinkan di grup ini. Warn ${point}/${WARN_MAX}.`);
      }
      return true;
    };

    // Ban: revoke pesan user banned yang sampai hook (gate command global
    // tetap butuh host; command plugin admin/manage sudah gate sendiri).
    // Cache hanya hasil positif: ban baru harus langsung berlaku di hook
    // (cache negatif bikin ban telat sampai TTL habis). Baca db user
    // sendiri ter-cache 30 dtk di lib/data/db.js.
    const cachedBan = bannedCache.get(senderNum);
    let banned = Boolean(cachedBan && cachedBan.exp > Date.now());
    if (!banned) {
      const u = await ctx.db.users.get(senderJid).catch(() => null);
      banned = Boolean(u?.banned);
      if (banned) {
        if (bannedCache.size > 256) bannedCache.clear();
        bannedCache.set(senderNum, { banned, exp: Date.now() + 60_000 });
      }
    }
    if (banned) {
      await revoke();
      await warnReply(`⛔ @${senderNum} kamu di-ban dari bot ini.`);
      return;
    }

    if (on('sholatreminder')) await maybeSholatReminder(ctx).catch(() => {});

    const msg = ctx.event?.message || {};
    if (on('antibot') && String(ctx.sender || '').endsWith('@bot')) {
      if (await punish('bot', 'akun bot')) return;
    }
    if (on('antigroupstatus') && (msg.groupStatusMessageV2 || msg.groupStatusMessage)) {
      if (await punish('groupstatus', 'status grup')) return;
    }
    if (on('antiwalink') && WA_LINK_RE.test(text || '')) {
      if (await punish('walink', 'link WhatsApp')) return;
    }
    if (on('antitoxic') && TOXIC_RE.test(text || '')) {
      if (await punish('toxic', 'kata toxic')) return;
    }
    const ci = msg.extendedTextMessage?.contextInfo || {};
    const mentionCount = (ci.mentionedJid || ctx.mentions || []).length;
    if (on('antitagall') && (mentionCount >= 10 || (ci.groupMentions || []).length)) {
      if (await punish('tagall', 'tag semua')) return;
    }
    if (on('antitagstatus')
      && ((ci.mentionedJid || []).includes(jid) || msg.groupStatusMessageV2)) {
      if (await punish('tagstatus', 'tag status')) return;
    }
    if (on('antispam')) {
      const key = `${jid}|${senderNum}`;
      const now = Date.now();
      const hits = (spamHits.get(key) || []).filter((t) => now - t < 10_000);
      hits.push(now);
      if (spamHits.size > 512) spamHits.clear();
      spamHits.set(key, hits);
      if (hits.length > 5 || (text || '').length > 2048) {
        spamHits.set(key, []);
        if (await punish('spam', 'spam')) return;
      }
    }
    if (on('autosticker') && msg.imageMessage) {
      const now = Date.now();
      if (now - (stickerThrottle.get(senderNum) || 0) < 10_000) return;
      stickerThrottle.set(senderNum, now);
      if (stickerThrottle.size > 256) stickerThrottle.clear();
      const media = await ctx.downloadMedia({ maxBytes: 5 * 1048576 }).catch(() => null);
      if (!media) return;
      const out = ctx.net.tmpPath('.webp');
      try {
        await new Bun.Image(await Bun.file(media.path).arrayBuffer())
          .resize(512, 512).webp().write(out);
        await ctx.ui.sendMedia(ctx.client, jid,
          { type: 'sticker', media: out, mimetype: 'image/webp' });
      } catch { /* gambar rusak: diam */ } finally {
        media.cleanup(); rmSync(out, { force: true });
      }
    }
  },

  // Antirejoin: user yang pernah di-kick lewat bot masuk lagi -> keluarkan.
  async onGroup(ctx) {
    const { event, jid } = ctx;
    if (event?.action !== 'add' || !toggleOn(ctx, 'antirejoin', jid)) return;
    const kicked = ctx.state.get(`kicked:${jid}`, []);
    if (!kicked.length) return;
    for (const p of event.participants || []) {
      const target = p.phoneJid || p.jid;
      if (!target || !kicked.includes(numOf(target))) continue;
      try {
        await ctx.client.group.removeParticipants(jid, [target]);
        await ctx.client.message.send(jid,
          `⛔ @${numOf(target)} sebelumnya dikeluarkan dari grup ini (antirejoin ON), dikeluarkan lagi.`,
          { mentions: [target] });
      } catch { /* bot bukan admin */ }
    }
  },
};

// Pengingat sholat oportunistik: jadwal Aladhan per hari di-cache state,
// dicek saat pesan masuk; kirim sekali per waktu sholat per grup bila
// pesan datang dalam 10 menit setelah waktunya (Asia/Pontianak).
async function maybeSholatReminder(ctx) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Pontianak', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const dateKey = `${get('year')}-${get('month')}-${get('day')}`;
  const city = ctx.config.city || 'Pontianak';
  const cacheKey = `sholat:${dateKey}:${city}`;
  let timings = ctx.state.get(cacheKey, null);
  if (!timings) {
    const data = await ctx.net.fetchJson(
      `https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(city)}&country=Indonesia&method=20`);
    const t = data?.data?.timings;
    if (!t) return;
    timings = { Subuh: t.Fajr, Dzuhur: t.Dhuhr, Ashar: t.Asr, Maghrib: t.Maghrib, Isya: t.Isha };
    ctx.state.set(cacheKey, timings);
  }
  const nowMin = Number(get('hour')) * 60 + Number(get('minute'));
  for (const [name, hm] of Object.entries(timings)) {
    const [h, m] = String(hm).split(':').map(Number);
    const diff = nowMin - (h * 60 + m);
    if (diff < 0 || diff > 10) continue;
    const sentKey = `sholatSent:${ctx.jid}:${dateKey}:${name}`;
    if (ctx.state.get(sentKey, false)) return;
    ctx.state.set(sentKey, true);
    await ctx.client.message.send(ctx.jid,
      `🕌 Waktu *${name}* untuk ${city} (${hm} WIB). Selamat menunaikan ibadah sholat.`);
    return;
  }
}
