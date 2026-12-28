// commands: mute, unmute, closegc, opengc, delete, setgcdesc, setgcname, setgcpp, setleft, setwelcome, upgcsw, +warn, -warn, add, kick, promote, demote, sider, everyone, hidetag, totag, adminonly, antibot, antidelete, antiporn, antigroupstatus, antirejoin, antispam, antitagall, antitagstatus, antitoxic, antiwalink, autosticker, labelupdate, sholatreminder, couple, getgcsw, getpp, gclink, joinreq, accjoin, rejjoin, rvo, revokelink, totalchat
// category: admin
// description: admin grup, moderasi, info/link/join grup
// hooks: message, group
// Porting admin-tools + group roccky_bot ke zapo-js lite. Toggle moderasi
// disimpan di state (cek cepat hook) + mirror db.groups/chats.
// PENTING soal hook host (index.js): onMessage hanya dipanggil untuk
// pesan GRUP yang berteks dan (mirip-link ATAU config
// features.hooksAllMessages=true). Jadi antiwalink jalan default,
// sedangkan antitoxic/antispam/antitag*/autosticker/sholatreminder/
// ban-revoke baru penuh bila hooksAllMessages dinyalakan; pesan tanpa
// teks (gambar tanpa caption, revoke/antidelete, sticker) dibuang host
// sebelum hook. Toggle yang belum bisa enforcement dijawab jujur.
import { rmSync } from 'node:fs';

const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const jidOf = (num) => `${num}@s.whatsapp.net`;
const WA_LINK_RE = /(chat\.whatsapp\.com\/|wa\.me\/|api\.whatsapp\.com\/|whatsapp\.com\/channel\/)/i;
const TOXIC = ['ajg', 'anjg', 'anjir', 'anying', 'babi', 'bacot', 'bajingan', 'bangsat', 'bego', 'biadab', 'bitch', 'bodoh', 'bokep', 'dajjal', 'dancok', 'fuck', 'goblok', 'idiot', 'jancok', 'kontol', 'lonte', 'memek', 'ngentot', 'pantek', 'pler', 'puki', 'sange', 'setan', 'tai', 'titit', 'tolol', 'xnxx'];
const TOXIC_RE = new RegExp(`\\b(${TOXIC.join('|')})\\b`, 'i');
const TOGGLES = ['adminonly', 'antibot', 'antidelete', 'antiporn', 'antigroupstatus',
  'antirejoin', 'antispam', 'antitagall', 'antitagstatus', 'antitoxic',
  'antiwalink', 'autosticker', 'labelupdate', 'sholatreminder'];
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
const ADMIN_CMDS = new Set(['mute', 'unmute', 'closegc', 'opengc', 'delete', 'setgcdesc',
  'setgcname', 'setgcpp', 'setleft', 'setwelcome', 'upgcsw', '+warn', '-warn', 'add',
  'kick', 'promote', 'demote', 'sider', 'everyone', 'hidetag', 'totag', 'gclink',
  'joinreq', 'accjoin', 'rejjoin', 'revokelink', ...TOGGLES]);
const WARN_MAX = 5;
const DAY = 86_400_000;

// State modul kecil & bounded: rate spam, throttle peringatan, hitungan
// chat sesi (totalchat), cache banned. Semua dibersihkan saat membesar.
const spamHits = new Map(); // `${jid}|${sender}` -> [ts]
const lastWarnReply = new Map();
const sessionChat = new Map(); // jid -> Map(senderNum -> count)
const bannedCache = new Map(); // senderNum -> {banned, exp}
const stickerThrottle = new Map();

async function meta(ctx) {
  return ctx.client.group.queryGroupMetadata(ctx.jid);
}
function findParticipant(m, targetJid) {
  const n = numOf(targetJid);
  return (m?.participants || []).find((p) => numOf(p.jid) === n || numOf(p.phoneNumber) === n);
}
async function isAdmin(ctx, m) {
  if (ctx.isOwner) return true;
  try {
    const p = findParticipant(m || await meta(ctx), ctx.senderAlt || ctx.sender)
      || findParticipant(m || await meta(ctx), ctx.sender);
    return Boolean(p && (p.isAdmin || p.isSuperAdmin));
  } catch { return false; }
}
async function isPartner(ctx, targetJid) {
  try { return Boolean((await ctx.db.users.get(targetJid)).partner); } catch { return false; }
}
// Target: semua mention + nomor di teks + pengirim pesan dikutip. Cap 10.
function targets(ctx) {
  const out = [];
  const seen = new Set();
  const push = (jid) => {
    const n = numOf(jid);
    if (n && !seen.has(n) && out.length < 10) { seen.add(n); out.push(jidOf(n)); }
  };
  for (const m of ctx.mentions || []) push(m);
  for (const t of String(ctx.text || '').split(/\s+/)) {
    if (/^\+?\d{8,15}$/.test(t)) push(t.replace(/^0/, '62'));
  }
  if (!out.length && ctx.quotedSender) push(ctx.quotedSender);
  return out;
}
async function protectedReason(ctx, targetJid) {
  const n = numOf(targetJid);
  if (ctx.config.owner && n === ctx.config.owner) return 'owner';
  if (ctx.config.phone && n === ctx.config.phone) return 'bot';
  if (await isPartner(ctx, targetJid)) return 'partner';
  return '';
}
const toggleOn = (ctx, name, jid = ctx.jid) => Boolean(ctx.state.get(`${name}:${jid}`, false));
function setToggle(ctx, name, on, jid = ctx.jid) {
  ctx.state.set(`${name}:${jid}`, on);
  ctx.db?.groups.upsert(jid, { [name]: on }).catch(() => {});
  ctx.db?.chats.upsert(jid, { isGroup: true, [name]: on }).catch(() => {});
}
function rememberKicked(ctx, jid, targetJid) {
  const key = `kicked:${jid}`;
  const list = ctx.state.get(key, []);
  const n = numOf(targetJid);
  if (n && !list.includes(n)) ctx.state.set(key, [...list, n].slice(-100));
}

// Warn bertahap di db.groups.warns {num:{point,kind...}}; 5 = kick.
async function addWarn(ctx, targetJid, kind) {
  const g = await ctx.db.groups.get(ctx.jid, { light: true });
  const warns = { ...(g.warns || {}) };
  const n = numOf(targetJid);
  const entry = { ...(warns[n] || { point: 0 }) };
  entry.point = Math.min(WARN_MAX, (Number(entry.point) || 0) + 1);
  entry[kind] = (Number(entry[kind]) || 0) + 1;
  entry.updatedAt = Date.now();
  warns[n] = entry;
  await ctx.db.groups.upsert(ctx.jid, { warns });
  return entry.point;
}
async function resetWarn(ctx, targetJid) {
  const g = await ctx.db.groups.get(ctx.jid, { light: true });
  const warns = { ...(g.warns || {}) };
  delete warns[numOf(targetJid)];
  await ctx.db.groups.upsert(ctx.jid, { warns });
}
async function kickOne(ctx, targetJid) {
  const res = await ctx.client.group.removeParticipants(ctx.jid, [targetJid]);
  const ok = res?.[0]?.status === 'ok' || res?.[0]?.code === 200;
  if (ok) rememberKicked(ctx, ctx.jid, targetJid);
  return ok;
}

// --- media pesan masuk (langsung / dikutip, termasuk envelope) ---------
const MEDIA_FIELDS = [
  ['imageMessage', 'image'], ['videoMessage', 'video'], ['audioMessage', 'audio'],
  ['stickerMessage', 'sticker'], ['documentMessage', 'document'], ['ptvMessage', 'ptv'],
];
function unwrap(msg) {
  let m = msg || {};
  for (let i = 0; i < 4; i += 1) {
    const inner = m.ephemeralMessage?.message || m.viewOnceMessage?.message
      || m.viewOnceMessageV2?.message || m.viewOnceMessageV2Extension?.message
      || m.groupStatusMessage?.message || m.groupStatusMessageV2?.message
      || m.documentWithCaptionMessage?.message;
    if (!inner) break;
    m = inner;
  }
  return m;
}
function mediaOf(msg) {
  const m = unwrap(msg);
  for (const [field, kind] of MEDIA_FIELDS) {
    if (m[field]) return { field, kind, node: m[field], message: m };
  }
  return null;
}
function quotedMessage(ctx) {
  const m = ctx.event?.message || {};
  const ci = m.extendedTextMessage?.contextInfo || m.imageMessage?.contextInfo
    || m.videoMessage?.contextInfo || m.documentMessage?.contextInfo || {};
  return { ci, quoted: ci.quotedMessage || null };
}
// Download media langsung/dikutip ke file spool. Return null bila tidak ada.
async function downloadMedia(ctx, { quotedOnly = false, maxBytes = 16 * 1048576 } = {}) {
  const { quoted } = quotedMessage(ctx);
  const direct = ctx.event?.message;
  const found = (quoted && mediaOf(quoted)) || (!quotedOnly && mediaOf(direct));
  if (!found) return null;
  const path = ctx.net.tmpPath('.media');
  try {
    await ctx.client.message.downloadToFile({ [found.field]: found.node }, path, { maxBytes });
  } catch (error) {
    rmSync(path, { force: true });
    throw error;
  }
  return {
    path, kind: found.kind,
    mimetype: found.node.mimetype || '',
    caption: found.node.caption || '',
    ptt: Boolean(found.node.ptt),
    cleanup: () => rmSync(path, { force: true }),
  };
}
async function imageJpegBytes(ctx, path, size = 640) {
  const out = ctx.net.tmpPath('.jpg');
  try {
    await new Bun.Image(await Bun.file(path).arrayBuffer()).resize(size, size).jpeg().write(out);
    return new Uint8Array(await Bun.file(out).arrayBuffer());
  } finally { rmSync(out, { force: true }); }
}
// Kirim status grup (groupStatusMessageV2 mentah; zapo tidak punya typed
// builder-nya, tapi menerima Proto.IMessage). Belum terverifikasi live.
async function sendGroupStatus(ctx, jid, { text, media }) {
  let inner;
  if (media) {
    const type = media.kind === 'audio' ? 'audio' : media.kind === 'video' || media.kind === 'ptv' ? 'video' : 'image';
    const up = await ctx.client.message.upload(media.path, {
      type, mimetype: media.mimetype || undefined,
    });
    const node = {
      url: up.url, directPath: up.directPath, mediaKey: up.mediaKey,
      fileSha256: up.fileSha256, fileEncSha256: up.fileEncSha256,
      fileLength: up.fileLength, mediaKeyTimestamp: up.mediaKeyTimestamp,
      mimetype: up.mimetype || media.mimetype,
      ...(text && type !== 'audio' ? { caption: text } : {}),
      ...(type === 'audio' ? { ptt: media.ptt } : {}),
    };
    inner = { [`${type}Message`]: node };
  } else {
    inner = { extendedTextMessage: { text, backgroundArgb: 0xff128c7e } };
  }
  return ctx.client.message.send(jid, { groupStatusMessageV2: { message: inner } });
}

export default {
  commands: ['mute', 'unmute', 'closegc', 'opengc', 'delete', 'setgcdesc', 'setgcname',
    'setgcpp', 'setleft', 'setwelcome', 'upgcsw', '+warn', '-warn', 'add', 'kick',
    'promote', 'demote', 'sider', 'everyone', 'hidetag', 'totag', ...TOGGLES,
    'couple', 'getgcsw', 'getpp', 'gclink', 'joinreq', 'accjoin', 'rejjoin', 'rvo',
    'revokelink', 'totalchat'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();

    // Gate banned untuk command plugin ini (gate global butuh host).
    if (!ctx.isOwner) {
      const me = await ctx.db.users.get(ctx.senderAlt || ctx.sender).catch(() => null);
      if (me?.banned) { await send('⛔ Kamu di-ban dari bot ini. Hubungi owner.'); return; }
    }
    if (command === 'getpp') return getpp(ctx, send);
    if (!jid.endsWith('@g.us')) { await send('Command ini khusus grup.'); return; }

    // Mute: bot diam di grup ini kecuali admin/owner & .unmute.
    if (toggleOn(ctx, 'mute') && command !== 'unmute' && !ctx.isOwner
      && !(await isAdmin(ctx))) return;
    if (ADMIN_CMDS.has(command) && !(await isAdmin(ctx))) {
      await send('Hanya admin grup / owner yang bisa pakai command ini.');
      return;
    }
    if (!ADMIN_CMDS.has(command) && toggleOn(ctx, 'adminonly') && !(await isAdmin(ctx))) {
      await send('🔒 Adminonly ON: command bot di grup ini khusus admin.');
      return;
    }

    if (command === 'mute' || command === 'unmute') {
      const on = command === 'mute';
      if (toggleOn(ctx, 'mute') === on) { await send(on ? '🔇 Bot sudah mute di grup ini.' : '🔊 Bot sudah aktif di grup ini.'); return; }
      setToggle(ctx, 'mute', on);
      await send(on
        ? '🔇 Bot mute di grup ini. Admin/owner tetap bisa command; ketik .unmute untuk mengaktifkan. (Command plugin lain butuh gate host agar ikut diam.)'
        : '🔊 Bot aktif lagi di grup ini.');
      return;
    }
    if (command === 'closegc' || command === 'opengc') {
      await client.group.setSetting(jid, 'announcement', command === 'closegc');
      await send(command === 'closegc'
        ? '🔒 Grup ditutup: hanya admin yang bisa kirim pesan.'
        : '🔓 Grup dibuka: semua anggota bisa kirim pesan.');
      return;
    }
    if (command === 'delete') {
      const { ci } = quotedMessage(ctx);
      if (!ci.stanzaId) { await send(`Reply pesan yang mau dihapus dengan ${prefix}delete`); return; }
      const participant = ci.participant || ctx.quotedSender || undefined;
      await send({
        type: 'revoke',
        target: {
          remoteJid: jid, id: ci.stanzaId,
          fromMe: Boolean(ctx.config.phone && numOf(participant) === ctx.config.phone),
          participant,
        },
      });
      await send('🗑️ Pesan dihapus (butuh bot admin untuk pesan orang lain).');
      return;
    }
    if (command === 'setgcname' || command === 'setgcdesc') {
      const isName = command === 'setgcname';
      if (!arg) { await send(`Pakai: ${prefix}${command} <${isName ? 'nama baru, maks 100' : 'deskripsi baru / hapus, maks 1000'}>`); return; }
      if (arg.length > (isName ? 100 : 1000)) { await send(`❌ Maks ${isName ? 100 : 1000} karakter.`); return; }
      if (isName) await client.group.setSubject(jid, arg);
      else await client.group.setDescription(jid, arg.toLowerCase() === 'hapus' ? null : arg);
      await send(isName ? `✅ Nama grup diganti: *${arg}*` : '✅ Deskripsi grup diperbarui.');
      return;
    }
    if (command === 'setgcpp') {
      const media = await downloadMedia(ctx, { maxBytes: 5 * 1048576 }).catch(() => null);
      if (!media || media.kind !== 'image') {
        media?.cleanup();
        await send(`Reply/kirim gambar dengan caption ${prefix}setgcpp`);
        return;
      }
      try {
        await client.profile.setProfilePicture(await imageJpegBytes(ctx, media.path), jid);
        await send('✅ Foto grup diganti.');
      } finally { media.cleanup(); }
      return;
    }
    if (command === 'setwelcome' || command === 'setleft') {
      const isWelcome = command === 'setwelcome';
      if (!arg) {
        await send(`Pakai: ${prefix}${command} <teks> — placeholder @user @group @count @desc (gaya lama +tag/+grup juga diterima)`);
        return;
      }
      const tpl = arg.replaceAll('+tag', '@user').replaceAll('+grup', '@group').slice(0, 1000);
      await ctx.db.groups.upsert(jid, { [isWelcome ? 'welcomeText' : 'goodbyeText']: tpl });
      // Sekalian nyalakan toggle-nya (state + db, pola group.js).
      const name = isWelcome ? 'welcome' : 'goodbye';
      ctx.state.set(`${name}:${jid}`, true);
      ctx.db.groups.upsert(jid, { [name]: true }).catch(() => {});
      ctx.db.chats.upsert(jid, { isGroup: true, [name]: true }).catch(() => {});
      await send(`✅ Pesan ${isWelcome ? 'welcome' : 'left'} disimpan & diaktifkan:\n${tpl}`);
      return;
    }
    if (command === 'upgcsw') {
      const media = await downloadMedia(ctx).catch(() => null);
      if (!media && !arg) { await send(`Pakai: ${prefix}upgcsw <teks>, atau reply media dengan ${prefix}upgcsw [caption]`); return; }
      try {
        await sendGroupStatus(ctx, jid, { text: arg || media?.caption || '', media });
        await send('✅ Status grup terkirim.');
      } finally { media?.cleanup(); }
      return;
    }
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
    if (command === '+warn' || command === '-warn') {
      const [target] = targets(ctx);
      if (!target) { await send(`Pakai: ${prefix}${command} @tag / 628xxx / reply pesan`); return; }
      const prot = await protectedReason(ctx, target);
      if (prot) { await send(`❌ Tidak bisa warn ${prot}.`); return; }
      if (command === '-warn') {
        const g = await ctx.db.groups.get(jid, { light: true });
        const entry = (g.warns || {})[numOf(target)];
        if (!entry?.point) { await send(`@${numOf(target)} belum punya warn.`, { mentions: [target] }); return; }
        entry.point -= 1;
        const warns = { ...(g.warns || {}), [numOf(target)]: entry };
        if (!entry.point) delete warns[numOf(target)];
        await ctx.db.groups.upsert(jid, { warns });
        await send(`✅ Warn @${numOf(target)} sekarang ${entry.point}/${WARN_MAX}.`, { mentions: [target] });
        return;
      }
      const point = await addWarn(ctx, target, 'manual');
      if (point >= WARN_MAX) {
        await resetWarn(ctx, target);
        const ok = await kickOne(ctx, target).catch(() => false);
        await send(`⛔ @${numOf(target)} warn ${WARN_MAX}/${WARN_MAX} — ${ok ? 'dikeluarkan dari grup.' : 'gagal dikeluarkan (bot bukan admin?).'}`, { mentions: [target] });
      } else {
        await send(`⚠️ @${numOf(target)} warn ${point}/${WARN_MAX}.`, { mentions: [target] });
      }
      return;
    }
    if (['add', 'kick', 'promote', 'demote'].includes(command)) {
      const list = targets(ctx);
      if (!list.length) { await send(`Pakai: ${prefix}${command} @tag / 628xxx (boleh banyak, maks 10)`); return; }
      const m = await meta(ctx);
      const usable = [];
      const notes = [];
      for (const target of list) {
        const prot = await protectedReason(ctx, target);
        if (prot) { notes.push(`@${numOf(target)} dilewati (${prot})`); continue; }
        const member = findParticipant(m, target);
        if (command !== 'add' && !member) { notes.push(`@${numOf(target)} bukan anggota grup`); continue; }
        if (command === 'add' && member) { notes.push(`@${numOf(target)} sudah anggota`); continue; }
        usable.push(member?.phoneNumber || member?.jid || target);
      }
      if (usable.length) {
        const fn = { add: 'addParticipants', kick: 'removeParticipants', promote: 'promoteParticipants', demote: 'demoteParticipants' }[command];
        const results = await client.group[fn](jid, usable);
        for (const [i, target] of usable.entries()) {
          const r = results?.[i];
          const ok = r?.status === 'ok' || r?.code === 200;
          if (ok && command === 'kick') rememberKicked(ctx, jid, target);
          notes.push(`${ok ? '✅' : '❌'} @${numOf(target)} ${command}${ok ? '' : ` gagal (kode ${r?.code ?? '?'})`}`);
        }
      }
      await send(notes.join('\n'), { mentions: list });
      return;
    }
    if (command === 'sider') {
      const m = await meta(ctx);
      const now = Date.now();
      const candidates = (m.participants || [])
        .filter((p) => !p.isAdmin && !p.isSuperAdmin && (p.phoneNumber || p.jid))
        .slice(0, 200);
      const siders = [];
      for (let i = 0; i < candidates.length; i += 10) {
        const batch = candidates.slice(i, i + 10);
        const docs = await Promise.all(batch.map((p) =>
          ctx.db.users.get(p.phoneNumber || p.jid).catch(() => null)));
        for (const [k, p] of batch.entries()) {
          const target = p.phoneNumber || p.jid;
          if (await protectedReason(ctx, target)) continue;
          const u = docs[k];
          const unseen = !u || (!u.name && !u.commandCount && !u.limitDate);
          if (unseen || now - (u.lastSeen || 0) > 7 * DAY) siders.push(target);
        }
      }
      if (!siders.length) { await send('👀 Tidak ada sider (semua anggota tercatat aktif ≤7 hari).'); return; }
      const shown = siders.slice(0, 50);
      const listText = shown.map((t) => `@${numOf(t)}`).join(' ');
      if (arg.toLowerCase() !== '-y') {
        const body = `👀 *Sider* (${siders.length} anggota tidak tercatat aktif >7 hari / belum pernah chat sejak bot masuk):\n${listText}\n\nKeluarkan semua? Ketik ${prefix}sider -y`;
        try {
          await ctx.ui.sendButtons(client, jid, {
            text: body, footer: 'roccky-lite',
            buttons: [{ text: '👋 Keluarkan sider', id: `${prefix}sider -y` }],
            mentions: shown,
          });
        } catch { await send(body, { mentions: shown }); }
        return;
      }
      const results = await client.group.removeParticipants(jid, siders.slice(0, 50));
      let ok = 0;
      for (const [i, target] of siders.slice(0, 50).entries()) {
        if (results?.[i]?.status === 'ok' || results?.[i]?.code === 200) {
          ok += 1; rememberKicked(ctx, jid, target);
        }
      }
      await send(`👋 Sider dikeluarkan: ${ok}/${Math.min(siders.length, 50)}${siders.length > 50 ? ` (sisa ${siders.length - 50} jalankan lagi)` : ''}.`, { mentions: shown });
      return;
    }
    if (['everyone', 'hidetag', 'totag'].includes(command)) {
      const m = await meta(ctx);
      const members = (m.participants || []).slice(0, 256);
      const mentions = members.map((p) => p.phoneNumber || p.jid);
      if (command === 'totag') {
        const media = await downloadMedia(ctx, { quotedOnly: true }).catch(() => null);
        if (media) {
          try {
            await ctx.ui.sendMedia(client, jid, {
              type: media.kind === 'sticker' ? 'sticker' : media.kind,
              media: media.path, mimetype: media.mimetype || undefined,
              caption: arg || media.caption || undefined, mentions,
            });
          } finally { media.cleanup(); }
          return;
        }
        const { quoted } = quotedMessage(ctx);
        const qText = quoted?.conversation || quoted?.extendedTextMessage?.text || '';
        await send(arg || qText || '📣', { mentions });
        return;
      }
      const body = arg || (command === 'everyone' ? '@everyone' : '📣');
      await send({
        type: 'text', text: body,
        contextInfo: {
          mentionedJids: mentions,
          ...(command === 'everyone'
            ? { raw: { groupMentions: [{ groupJid: jid, groupSubject: 'everyone' }] } } : {}),
        },
      }, { mentions });
      return;
    }
    if (command === 'couple') {
      const m = await meta(ctx);
      const members = (m.participants || []).map((p) => p.phoneNumber || p.jid).filter(Boolean);
      if (members.length < 2) { await send('Anggota grup kurang dari 2.'); return; }
      const a = members[Math.floor(Math.random() * members.length)];
      let b = a;
      while (b === a) b = members[Math.floor(Math.random() * members.length)];
      await send(`🎲 *Random Best Couple*: @${numOf(a)} 💞 @${numOf(b)}`, { mentions: [a, b] });
      return;
    }
    if (command === 'getgcsw' || command === 'rvo') {
      const me = await ctx.db.users.get(ctx.senderAlt || ctx.sender).catch(() => null);
      if (!ctx.isOwner && !ctx.events.isPremiumUser(me)) {
        await send(`⭐ ${prefix}${command} khusus premium. Ketik ${prefix}buyprem untuk info.`);
        return;
      }
      const { quoted } = quotedMessage(ctx);
      if (!quoted) { await send(`Reply ${command === 'rvo' ? 'pesan view-once' : 'status grup'} dengan ${prefix}${command}`); return; }
      const isGcsw = Boolean(quoted.groupStatusMessageV2 || quoted.groupStatusMessage);
      const isVo = Boolean(quoted.viewOnceMessage || quoted.viewOnceMessageV2 || quoted.viewOnceMessageV2Extension);
      if (command === 'getgcsw' && !isGcsw) { await send('Itu bukan status grup. Reply status grupnya ya.'); return; }
      if (command === 'rvo' && !isVo) { await send('Itu bukan pesan view-once.'); return; }
      const found = mediaOf(quoted);
      if (!found) {
        const inner = unwrap(quoted);
        const t = inner.conversation || inner.extendedTextMessage?.text;
        await send(t ? `💬 Isi ${command === 'rvo' ? 'view-once' : 'status grup'}:\n${t}` : 'Tidak ada media/teks yang bisa diambil.');
        return;
      }
      const media = await downloadMedia(ctx, { quotedOnly: true });
      try {
        await ctx.ui.sendMedia(client, jid, {
          type: media.kind, media: media.path,
          mimetype: media.mimetype || undefined,
          caption: media.caption || undefined,
        });
      } finally { media.cleanup(); }
      return;
    }
    if (command === 'gclink' || command === 'revokelink') {
      const code = command === 'gclink'
        ? await client.group.queryInviteCode(jid)
        : (await client.group.revokeInvite(jid))?.code;
      await send(`🔗 *Link grup*${command === 'revokelink' ? ' (baru, link lama mati)' : ''}:\nhttps://chat.whatsapp.com/${code}`);
      return;
    }
    if (['joinreq', 'accjoin', 'rejjoin'].includes(command)) {
      const requests = await client.group.queryMembershipApprovalRequests(jid);
      if (command === 'joinreq') {
        if (!requests?.length) { await send('📩 Tidak ada permintaan join yang menunggu.'); return; }
        const lines = requests.slice(0, 20).map((r, i) =>
          `${i + 1}. @${numOf(r.requestorPhone || r.jid)} — ${prefix}accjoin ${i + 1} / ${prefix}rejjoin ${i + 1}`);
        const body = `📩 *Permintaan join* (${requests.length})\n${lines.join('\n')}`;
        try {
          await ctx.ui.sendList(client, jid, {
            text: body, footer: 'roccky-lite', buttonTitle: 'Proses',
            sections: [{
              title: 'Setujui',
              rows: requests.slice(0, 10).map((r, i) => ({
                title: `✅ Setujui @${numOf(r.requestorPhone || r.jid)}`,
                description: `permintaan ${i + 1}`, id: `${prefix}accjoin ${i + 1}`,
              })),
            }, {
              title: 'Tolak',
              rows: requests.slice(0, 10).map((r, i) => ({
                title: `❌ Tolak @${numOf(r.requestorPhone || r.jid)}`,
                description: `permintaan ${i + 1}`, id: `${prefix}rejjoin ${i + 1}`,
              })),
            }],
          });
        } catch { await send(body); }
        return;
      }
      const idx = Number(arg) - 1;
      const byNum = requests?.find((r) => numOf(r.requestorPhone || r.jid) === numOf(arg));
      const target = byNum || requests?.[idx];
      if (!target) { await send(`Permintaan tidak ketemu. Lihat ${prefix}joinreq lalu pakai nomornya.`); return; }
      const targetJid = target.jid;
      if (command === 'accjoin') await client.group.approveMembershipRequests(jid, [targetJid]);
      else await client.group.rejectMembershipRequests(jid, [targetJid]);
      const shown = target.requestorPhone || targetJid;
      await send(`${command === 'accjoin' ? '✅ Disetujui' : '❌ Ditolak'}: @${numOf(shown)}`, { mentions: [shown] });
      return;
    }
    if (command === 'totalchat') {
      const chat = await ctx.db.chats.get(jid).catch(() => ({}));
      const session = sessionChat.get(jid);
      const top = session
        ? [...session.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
        : [];
      await send([
        '💬 *Total chat grup*',
        `Pesan tercatat bot: *${chat.messageCount || 0}* (sejak bot masuk, ter-throttle)`,
        top.length
          ? `Teraktif sesi ini:\n${top.map(([n, c], i) => `${i + 1}. @${n} — ${c} pesan`).join('\n')}`
          : 'Rincian per user sesi ini belum ada (butuh features.hooksAllMessages=true agar semua pesan terhitung).',
      ].join('\n'), top.length ? { mentions: top.map(([n]) => jidOf(n)) } : undefined);
    }
  },

  // Enforcement moderasi. Hanya dipanggil host untuk pesan grup berteks
  // yang mirip-link / semua pesan bila hooksAllMessages (lihat kepala).
  async onMessage(ctx) {
    const { jid, text } = ctx;
    if (!jid.endsWith('@g.us') || ctx.isOwner) return;
    const senderJid = ctx.senderAlt || ctx.sender;
    const senderNum = numOf(senderJid);

    // Hitungan sesi untuk totalchat (bounded).
    let perGroup = sessionChat.get(jid);
    if (!perGroup) {
      if (sessionChat.size > 64) sessionChat.clear();
      perGroup = new Map(); sessionChat.set(jid, perGroup);
    }
    if (perGroup.size > 512 && !perGroup.has(senderNum)) perGroup.clear();
    perGroup.set(senderNum, (perGroup.get(senderNum) || 0) + 1);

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
    // sendiri ter-cache 30 dtk di lib/db.js.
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
      const media = await downloadMedia(ctx, { maxBytes: 5 * 1048576 }).catch(() => null);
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

async function getpp(ctx, send) {
  const { jid, text, prefix } = ctx;
  const arg = String(text || '').trim().toLowerCase();
  let target;
  if (['gc', 'grup', 'group'].includes(arg)) {
    if (!jid.endsWith('@g.us')) { await send('Itu khusus di grup.'); return; }
    target = jid;
  } else {
    target = targets(ctx)[0] || ctx.senderAlt || ctx.sender;
    const prot = await protectedReason(ctx, target);
    if (prot && numOf(target) !== numOf(ctx.senderAlt || ctx.sender)) {
      await send(`❌ Foto profil ${prot} tidak bisa diambil.`);
      return;
    }
  }
  const pic = await ctx.client.profile.getProfilePicture(target, 'image').catch(() => null);
  if (!pic?.url) { await send('❌ Tidak ada foto profil / disembunyikan privasi.'); return; }
  const spool = await ctx.net.spool(pic.url, { maxBytes: 2 * 1048576 });
  try {
    await ctx.ui.sendMedia(ctx.client, jid, {
      type: 'image', media: spool.path,
      mimetype: spool.contentType.startsWith('image/') ? spool.contentType : 'image/jpeg',
      caption: target.endsWith('@g.us') ? '🖼️ Foto grup' : `🖼️ Foto profil @${numOf(target)}`,
      mentions: target.endsWith('@g.us') ? undefined : [target],
    });
  } finally { spool.cleanup(); }
  void prefix;
}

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
