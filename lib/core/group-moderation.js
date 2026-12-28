// Helper bersama plugin admin/* + group/* (pecahan plugins/admin.js +
// plugins/group.js tahap B4): gate admin grup, target, warn, toggle,
// status grup. Semantik gate persis file flat lama (urutan cek banned ->
// grup -> mute -> admin -> adminonly dipertahankan di adminPreamble).
import { rmSync } from 'node:fs';

export const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
export const jidOf = (num) => `${num}@s.whatsapp.net`;
export const TOGGLES = ['adminonly', 'antibot', 'antidelete', 'antiporn', 'antigroupstatus',
  'antirejoin', 'antispam', 'antitagall', 'antitagstatus', 'antitoxic',
  'antiwalink', 'autosticker', 'labelupdate', 'sholatreminder'];
export const ADMIN_CMDS = new Set(['mute', 'unmute', 'closegc', 'opengc', 'delete', 'setgcdesc',
  'setgcname', 'setgcpp', 'setleft', 'setwelcome', 'upgcsw', '+warn', '-warn', 'add',
  'kick', 'promote', 'demote', 'sider', 'everyone', 'hidetag', 'totag', 'gclink',
  'joinreq', 'accjoin', 'rejjoin', 'revokelink', ...TOGGLES]);
export const WARN_MAX = 5;

export async function meta(ctx) {
  return ctx.client.group.queryGroupMetadata(ctx.jid);
}
export function findParticipant(m, targetJid) {
  const n = numOf(targetJid);
  return (m?.participants || []).find((p) => numOf(p.jid) === n || numOf(p.phoneNumber) === n);
}
export async function isAdmin(ctx, m) {
  if (ctx.isOwner) return true;
  try {
    const p = findParticipant(m || await meta(ctx), ctx.senderAlt || ctx.sender)
      || findParticipant(m || await meta(ctx), ctx.sender);
    return Boolean(p && (p.isAdmin || p.isSuperAdmin));
  } catch { return false; }
}
export async function isPartner(ctx, targetJid) {
  try { return Boolean((await ctx.db.users.get(targetJid)).partner); } catch { return false; }
}

export function targets(ctx) {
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
export async function protectedReason(ctx, targetJid) {
  const n = numOf(targetJid);
  if (ctx.config.owner && n === ctx.config.owner) return 'owner';
  if (ctx.config.phone && n === ctx.config.phone) return 'bot';
  if (await isPartner(ctx, targetJid)) return 'partner';
  return '';
}

export const toggleOn = (ctx, name, jid = ctx.jid) => Boolean(ctx.state.get(`${name}:${jid}`, false));
export function setToggle(ctx, name, on, jid = ctx.jid) {
  ctx.state.set(`${name}:${jid}`, on);
  ctx.db?.groups.upsert(jid, { [name]: on }).catch(() => {});
  ctx.db?.chats.upsert(jid, { isGroup: true, [name]: on }).catch(() => {});
}
export function rememberKicked(ctx, jid, targetJid) {
  const key = `kicked:${jid}`;
  const list = ctx.state.get(key, []);
  const n = numOf(targetJid);
  if (n && !list.includes(n)) ctx.state.set(key, [...list, n].slice(-100));
}

// Warn bertahap di db.groups.warns {num:{point,kind...}}; 5 = kick.
export async function addWarn(ctx, targetJid, kind) {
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
export async function resetWarn(ctx, targetJid) {
  const g = await ctx.db.groups.get(ctx.jid, { light: true });
  const warns = { ...(g.warns || {}) };
  delete warns[numOf(targetJid)];
  await ctx.db.groups.upsert(ctx.jid, { warns });
}
export async function kickOne(ctx, targetJid) {
  const res = await ctx.client.group.removeParticipants(ctx.jid, [targetJid]);
  const ok = res?.[0]?.status === 'ok' || res?.[0]?.code === 200;
  if (ok) rememberKicked(ctx, ctx.jid, targetJid);
  return ok;
}

export async function imageJpegBytes(ctx, path, size = 640) {
  const out = ctx.net.tmpPath('.jpg');
  try {
    await new Bun.Image(await Bun.file(path).arrayBuffer()).resize(size, size).jpeg().write(out);
    return new Uint8Array(await Bun.file(out).arrayBuffer());
  } finally { rmSync(out, { force: true }); }
}
// Kirim status grup (groupStatusMessageV2 mentah; zapo tidak punya typed
// builder-nya, tapi menerima Proto.IMessage). Belum terverifikasi live.
export async function sendGroupStatus(ctx, jid, { text, media }, { includePtt = true } = {}) {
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
      ...(type === 'audio' && includePtt ? { ptt: media.ptt } : {}),
    };
    inner = { [`${type}Message`]: node };
  } else {
    inner = { extendedTextMessage: { text, backgroundArgb: 0xff128c7e } };
  }
  return ctx.client.message.send(jid, { groupStatusMessageV2: { message: inner } });
}

// isAdmin versi group.js lama (cek sender + senderAlt dua-duanya);
// beda tipis dari isAdmin admin.js di atas, dipertahankan persis.
export async function isGroupAdmin(ctx) {
  if (ctx.isOwner) return true;
  try {
    const meta = await ctx.client.group.queryGroupMetadata(ctx.jid);
    const me = numOf(ctx.sender);
    const alt = numOf(ctx.senderAlt);
    return meta.participants.some((p) => (p.isAdmin || p.isSuperAdmin)
      && (numOf(p.jid) === me || numOf(p.phoneNumber) === me || (alt && numOf(p.phoneNumber) === alt)));
  } catch { return false; }
}

// Preamble semua command admin/* persis urutan admin.js lama. Return
// true bila command harus berhenti (pesan penolakan sudah dikirim /
// diam saat mute). getpp lolos setelah cek banned (boleh di private).
export async function adminPreamble(ctx, send) {
  const { jid, command } = ctx;
  if (!ctx.isOwner) {
    const me = await ctx.db.users.get(ctx.senderAlt || ctx.sender).catch(() => null);
    if (me?.banned) { await send('⛔ Kamu di-ban dari bot ini. Hubungi owner.'); return true; }
  }
  if (command === 'getpp') return false;
  if (!jid.endsWith('@g.us')) { await send('Command ini khusus grup.'); return true; }
  if (toggleOn(ctx, 'mute') && command !== 'unmute' && !ctx.isOwner
    && !(await isAdmin(ctx))) return true;
  if (ADMIN_CMDS.has(command) && !(await isAdmin(ctx))) {
    await send('Hanya admin grup / owner yang bisa pakai command ini.');
    return true;
  }
  if (!ADMIN_CMDS.has(command) && toggleOn(ctx, 'adminonly') && !(await isAdmin(ctx))) {
    await send('🔒 Adminonly ON: command bot di grup ini khusus admin.');
    return true;
  }
  return false;
}

// add/kick/promote/demote: satu handler sama persis admin.js lama,
// dipakai file per fitur admin/{add,kick,promote}.js.
export async function memberAction(ctx, send, command) {
  const { client, jid, prefix } = ctx;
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

// Toggle antilink/welcome/goodbye/groupevent persis group.js lama
// (termasuk template custom welcome/goodbye set <teks>).
export async function groupToggleCommand(ctx, send, command) {
  const { jid, text, state, prefix } = ctx;
  const key = `${command}:${jid}`;
  const arg = text.trim();
  const lower = arg.toLowerCase();
  // Template custom: .welcome set <teks @user @group @count @desc>
  if ((command === 'welcome' || command === 'goodbye') && lower.startsWith('set ')) {
    if (!(await isGroupAdmin(ctx))) { await send('Hanya admin grup / owner yang bisa mengubah ini.'); return; }
    const tpl = arg.slice(4).trim().slice(0, 1000);
    if (!tpl) { await send(`Pakai: ${prefix}${command} set Halo @user, selamat datang di @group!`); return; }
    await ctx.db.groups.upsert(jid, { [`${command}Text`]: tpl });
    await send(`✅ Template ${command} disimpan. Placeholder: @user @group @count @desc`);
    return;
  }
  if (lower !== 'on' && lower !== 'off') {
    await send(`${command}: *${state.get(key, false) ? 'ON' : 'OFF'}* — pakai ${prefix}${command} on/off`
      + (command === 'welcome' || command === 'goodbye' ? ` atau ${prefix}${command} set <teks>` : ''));
    return;
  }
  if (!(await isGroupAdmin(ctx))) { await send('Hanya admin grup / owner yang bisa mengubah ini.'); return; }
  state.set(key, lower === 'on');
  // Mirror toggle ke doc database (state kv tetap sumber cek cepat).
  ctx.db?.groups.upsert(jid, { [command]: lower === 'on' }).catch(() => {});
  ctx.db?.chats.upsert(jid, { isGroup: true, [command]: lower === 'on' }).catch(() => {});
  await send(`✅ ${command} ${lower.toUpperCase()} untuk grup ini.`);
  return;
}
