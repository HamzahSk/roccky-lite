// Helper bersama plugin maker/* (pecahan maker.js lama): spool hasil
// provider + sniff/JSON error, kirim gambar/sticker (webp via
// Bun.Image), avatar fake/qc (gambar terlampir / foto profil pengirim
// di-upload ke uguu.se karena provider menerima URL), dispatch spec
// MAKER_SPECS + brathd premium + reaksi nekos.best. Di-import lazy per
// file plugin (../../lib/core/maker-shared.js), tidak termuat saat
// startup/idle. Perilaku & pesan persis maker.js lama; endpoint/spec
// tetap di lib/net/scrapers/maker.js (providerDown dijawab jujur).
import { closeSync, openSync, readSync, rmSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { apiUrl, pickText, pickUrl } from '../net/apis.js';
import {
  MAKER_SPECS, REACTIONS, REACTION_HEADERS, parseReaction,
  reactionUrl, sniffMedia, uploadUguu,
} from '../net/scrapers/maker.js';

// Baca kepala file saja (sniff/JSON error) tanpa menelan spool utuh.
export function readHead(path, max = 65536) {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(max);
    return buf.subarray(0, readSync(fd, buf, 0, max, 0));
  } finally { closeSync(fd); }
}
export const mediaCap = (ctx, hard = 8 * 1048576) => Math.min(ctx.config?.mediaMaxBytes || hard, hard);
const pushNameOf = (ctx) => ctx.event?.pushName || ctx.event?.notifyName || 'User';
const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0];

// Spool URL hasil provider lalu periksa isinya: provider kadang
// mengembalikan JSON {result:{download_url}} atau JSON error dengan
// HTTP 200 — jangan kirim itu sebagai gambar rusak. JSON berisi URL
// media di-spool sekali lagi (tetap lewat guard ctx.net).
async function spoolMaker(ctx, url, depth = 0, maxBytes) {
  const spool = await ctx.net.spool(url,
    { maxBytes: maxBytes || mediaCap(ctx), timeoutMs: 30_000 });
  let head; try { head = readHead(spool.path); } catch { head = Buffer.alloc(0); }
  if (sniffMedia(head)) return spool;
  const text = head.toString('utf8').trim();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* bukan JSON */ }
  const inner = parsed ? pickUrl(parsed) : null;
  spool.cleanup();
  if (inner && depth < 1) return spoolMaker(ctx, inner, depth + 1, maxBytes);
  const reason = (parsed && pickText(parsed)) || text.slice(0, 120);
  throw new Error(`provider tidak mengembalikan gambar${reason ? `: ${reason}` : ''}`);
}

// Kirim spool sebagai gambar/sticker. Sticker: webp apa adanya
// (animasi attp utuh), format lain di-convert Bun.Image fit 512
// (gif jadi frame pertama); convert gagal -> kirim gambar aslinya.
async function sendSpool(ctx, spool, { sticker = false, caption } = {}) {
  const sniff = sniffMedia(readHead(spool.path, 64));
  if (!sniff) throw new Error('hasil provider bukan gambar yang dikenali');
  if (sticker && sniff.kind !== 'webp') {
    const outPath = ctx.net.tmpPath('.webp');
    try {
      const bytes = await readFile(spool.path);
      const image = new Bun.Image(bytes);
      const meta = await image.metadata();
      const scale = Math.min(512 / (meta.width || 512), 512 / (meta.height || 512), 1);
      const w = Math.max(1, Math.round((meta.width || 512) * scale));
      const h = Math.max(1, Math.round((meta.height || 512) * scale));
      await new Bun.Image(bytes).resize(w, h).webp().write(outPath);
      return await ctx.ui.sendMedia(ctx.client, ctx.jid,
        { type: 'sticker', media: outPath, mimetype: 'image/webp' });
    } catch {
      // jatuh ke gambar asli di bawah (mis. gif yang tidak terbaca)
    } finally { rmSync(outPath, { force: true }); }
  }
  if (sticker && sniff.kind === 'webp') {
    return ctx.ui.sendMedia(ctx.client, ctx.jid,
      { type: 'sticker', media: spool.path, mimetype: 'image/webp' });
  }
  return ctx.ui.sendMedia(ctx.client, ctx.jid, {
    type: sniff.kind === 'mp4' ? 'video' : 'image',
    media: spool.path, mimetype: sniff.mime, caption,
  });
}

async function sendMakerUrl(ctx, url, opts = {}) {
  // bigImage (fakedana): hasil provider ~15 MB/3935px — spool cap
  // dinaikkan lalu downscale jpeg lebar maks 1080 agar ringan dikirim.
  const spool = await spoolMaker(ctx, url, 0, opts.bigImage ? 20 * 1048576 : undefined);
  try {
    if (opts.bigImage) {
      const outPath = ctx.net.tmpPath('.jpg');
      try {
        const bytes = await readFile(spool.path);
        const meta = await new Bun.Image(bytes).metadata();
        const w = Math.min(meta.width || 1080, 1080);
        const h = Math.max(1, Math.round((meta.height || w) * w / (meta.width || w)));
        await new Bun.Image(bytes).resize(w, h).jpeg().write(outPath);
        return await ctx.ui.sendMedia(ctx.client, ctx.jid,
          { type: 'image', media: outPath, mimetype: 'image/jpeg', caption: opts.caption });
      } catch { /* jatuh ke kirim asli di bawah */ } finally { rmSync(outPath, { force: true }); }
    }
    return await sendSpool(ctx, spool, opts);
  } finally { spool.cleanup(); }
}

// Gambar sumber user: quote/caption (image/sticker) -> download lokal.
// Return path tmp atau null bila tidak ada gambar terlampir.
async function attachedImagePath(ctx) {
  const message = ctx.event?.message || {};
  const quoted = message.extendedTextMessage?.contextInfo?.quotedMessage;
  let source = null;
  if (message.imageMessage || message.stickerMessage) source = ctx.event;
  else if (quoted?.imageMessage) source = { imageMessage: quoted.imageMessage };
  else if (quoted?.stickerMessage) source = { stickerMessage: quoted.stickerMessage };
  if (!source || typeof ctx.client?.message?.downloadToFile !== 'function') return null;
  const path = ctx.net.tmpPath('.img');
  try {
    await ctx.client.message.downloadToFile(source, path, { maxBytes: 5 * 1048576 });
    if (!statSync(path).size) throw new Error('gambar kosong');
    return path;
  } catch (error) {
    rmSync(path, { force: true });
    throw new Error(`gagal mengambil gambar terlampir: ${error.message}`);
  }
}

// Kecilkan lebar ke 720 (wanted/wasted) pakai Bun.Image; gambar yang
// sudah kecil / gagal dibaca diteruskan apa adanya.
async function resize720(ctx, path) {
  try {
    const bytes = await readFile(path);
    const meta = await new Bun.Image(bytes).metadata();
    if (!meta.width || meta.width <= 720) return path;
    const outPath = ctx.net.tmpPath('.jpg');
    const h = Math.max(1, Math.round(meta.height * 720 / meta.width));
    await new Bun.Image(bytes).resize(720, h).jpeg().write(outPath);
    rmSync(path, { force: true });
    return outPath;
  } catch { return path; }
}

// URL avatar publik untuk provider: gambar terlampir di-upload uguu;
// tanpa gambar, foto profil pengirim (spool -> upload; upload gagal ->
// URL CDN WhatsApp diteruskan langsung). needsImage = tanpa fallback PP.
async function avatarUrl(ctx, { needsImage = false, resize = false } = {}) {
  const attached = await attachedImagePath(ctx);
  if (attached) {
    const path = resize ? await resize720(ctx, attached) : attached;
    try { return await uploadUguu(path); } finally { rmSync(path, { force: true }); }
  }
  if (needsImage) {
    throw new Error(`reply gambar (atau kirim gambar dengan caption ${ctx.prefix}${ctx.command}) dulu ya`);
  }
  const me = ctx.senderAlt || ctx.sender;
  let ppUrl = null;
  try {
    ppUrl = (await ctx.client?.profile?.getProfilePicture?.(me))?.url || null;
  } catch { ppUrl = null; }
  if (!ppUrl) {
    throw new Error('foto profilmu tidak tersedia untuk avatar — reply gambar dengan command ini sebagai gantinya');
  }
  try {
    const spool = await ctx.net.spool(ppUrl, { maxBytes: 2 * 1048576, timeoutMs: 15_000 });
    try { return await uploadUguu(spool.path); } finally { spool.cleanup(); }
  } catch { return ppUrl; }
}

async function runSpec(ctx, spec) {
  const { command, text, prefix } = ctx;
  if (spec.providerDown) {
    await ctx.client.message.send(ctx.jid,
      `❌ ${prefix}${command} lagi tidak bisa: ${spec.providerDown}.`);
    return;
  }
  const arg = text.trim();
  if (!arg && !spec.noText) {
    await ctx.client.message.send(ctx.jid, `👉🏻 *Contoh*: ${prefix}${command} ${spec.example}`);
    return;
  }
  if (spec.max && arg.length > spec.max) {
    await ctx.client.message.send(ctx.jid, `❌ Maksimal ${spec.max} karakter.`);
    return;
  }
  const resolved = spec.resolve(arg, { pushName: pushNameOf(ctx) });
  const params = { ...(resolved.params || {}) };
  if (spec.avatarKey) {
    params[spec.avatarKey] = await avatarUrl(ctx,
      { needsImage: spec.needsImage, resize: spec.resize720 });
  }
  const url = resolved.url || apiUrl(resolved.provider, resolved.path, params);
  await sendMakerUrl(ctx, url, { sticker: spec.sticker, bigImage: spec.bigImage });
}

// brathd (premium di roccky_bot): nexray maker/brathd langsung
// (dulu brat -> upload -> tools/remini; remini live error 500).
async function runBratHd(ctx) {
  const { text, prefix } = ctx;
  const arg = text.trim();
  if (!arg) {
    await ctx.client.message.send(ctx.jid, `👉🏻 *Contoh*: ${prefix}brathd i'm here`);
    return;
  }
  if (arg.length > 150) {
    await ctx.client.message.send(ctx.jid, '❌ Maksimal 150 karakter.');
    return;
  }
  if (!ctx.isOwner) {
    const u = await ctx.db.users.get(ctx.senderAlt || ctx.sender);
    const premium = ctx.isPremiumUser(u);
    if (!premium) {
      await ctx.client.message.send(ctx.jid,
        `⭐ ${prefix}brathd khusus premium. Ketik ${prefix}buyprem untuk info, atau pakai ${prefix}brat (gratis).`);
      return;
    }
  }
  await sendMakerUrl(ctx, apiUrl('nexray', 'maker/brathd', { text: arg }), { sticker: true });
}

async function runReaction(ctx) {
  const data = await ctx.net.fetchJson(reactionUrl(ctx.command),
    { headers: REACTION_HEADERS, maxBytes: 64 * 1024, timeoutMs: 15_000 });
  const url = parseReaction(data);
  if (!url) throw new Error('nekos.best tidak mengembalikan gambar');
  await sendMakerUrl(ctx, url, { sticker: true });
  const target = ctx.mentions?.[0] || ctx.quotedSender || '';
  if (target) {
    const me = ctx.senderAlt || ctx.sender;
    const same = numOf(target) === numOf(me);
    await ctx.client.message.send(ctx.jid,
      `✨ @${numOf(me)} ${REACTIONS[ctx.command]} ${same ? 'themselves' : `@${numOf(target)}`}`,
      { mentions: same ? [me] : [me, target] });
  }
}

// Wrapper run() maker lama: reaksi jam pasir + error jadi pesan ❌
// (maks 300 karakter), bukan throw ke dispatch.
export async function runMaker(ctx, handler) {
  try {
    ctx.ui.react?.(ctx.client, ctx.event, '🕒').catch(() => {});
    await handler(ctx);
  } catch (error) {
    await ctx.client.message.send(ctx.jid,
      `❌ ${String(error?.message || error).slice(0, 300)}`).catch(() => {});
  }
}

// Dispatch command maker data-driven persis maker.js lama (selain
// tviral yang handler-nya di plugins/maker/tviral.js).
export async function runMakerCommand(ctx) {
  await runMaker(ctx, async () => {
    const { command } = ctx;
    if (command === 'brathd') await runBratHd(ctx);
    else if (REACTIONS[command]) await runReaction(ctx);
    else if (MAKER_SPECS[command]) await runSpec(ctx, MAKER_SPECS[command]);
    else await ctx.client.message.send(ctx.jid, `❌ Command maker tidak dikenal: ${command}`);
  });
}
