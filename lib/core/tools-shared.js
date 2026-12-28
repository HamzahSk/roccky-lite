// Helper bersama plugin tools/* + stalker/* (pecahan tools.js +
// tools-extra.js lama): media masuk (caption/reply/URL), upload gambar
// sementara ke uploader publik agar provider bisa mengambilnya, kirim
// hasil provider gambar/sticker, tabel IMAGE_PROVIDER + STALK dan
// formatStalk. Di-import lazy per file plugin
// (../../lib/core/tools-shared.js), tidak termuat saat startup/idle.
// Perilaku persis tools-extra.js lama: removewm + stalk + hd-video
// premium lewat ctx.premiumGate, format angka ctx.fmt.num.
import { readFileSync, rmSync, statSync } from 'node:fs';
import { apiJson, apiMedia, pickText, pickUrl, sendApiMedia } from '../net/apis.js';
import { providerDownError } from './errors.js';
import { uploadForProvider } from '../net/scrapers/tools.js';

export const IMG_MAX = 8 * 1048576;
export const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
export const clean = (v, max = 300) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
export const isHttpUrl = (v) => /^https?:\/\/[^\s<>]+$/i.test(v || '');
export const urlIn = (text) => String(text || '').match(/https?:\/\/[^\s<>]+/i)?.[0]?.replace(/[),.!?]+$/, '') || '';

// Gate premium: helper host ctx.premiumGate (lib/core/dispatch.js,
// semantik lama dipertahankan). Format angka: ctx.fmt.num.

// Media masuk: caption command / reply (quote) / URL di teks.
// Return { path, cleanup, mimetype, fileName, size, via } atau null.
const MEDIA_KEYS = ['imageMessage', 'videoMessage', 'audioMessage', 'stickerMessage', 'documentMessage'];
function mediaOf(message) {
  for (const key of MEDIA_KEYS) {
    if (message?.[key]) return { key, msg: message[key] };
  }
  return null;
}
export async function resolveMedia(ctx, { kinds, maxBytes, allowUrl = true } = {}) {
  const { client, net, text } = ctx;
  const quoted = ctx.event?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
  const direct = mediaOf(ctx.event?.message);
  const quotedMedia = mediaOf(quoted);
  const picked = quotedMedia
    ? { ...quotedMedia, source: { [quotedMedia.key]: quotedMedia.msg }, via: 'reply' }
    : direct ? { ...direct, source: ctx.event, via: 'caption' } : null;
  if (picked && (!kinds || kinds.includes(picked.key))) {
    const path = net.tmpPath('.bin');
    try {
      await client.message.downloadToFile(picked.source, path, { maxBytes });
      const size = statSync(path).size;
      if (!size) throw new Error('media kosong');
      if (size > maxBytes) throw new Error(`media melebihi batas ${Math.round(maxBytes / 1048576)} MB`);
      return {
        path, size, via: picked.via, key: picked.key,
        mimetype: picked.msg.mimetype || '', fileName: picked.msg.fileName || '',
        cleanup: () => rmSync(path, { force: true }),
      };
    } catch (error) {
      rmSync(path, { force: true });
      throw error;
    }
  }
  const url = allowUrl ? urlIn(text) : '';
  if (url) {
    const spool = await net.spool(url, { maxBytes });
    return {
      path: spool.path, size: spool.size, via: 'url', url,
      mimetype: spool.contentType || '', fileName: '',
      cleanup: () => spool.cleanup(),
    };
  }
  return null;
}
export const readBytes = (media) => readFileSync(media.path);

// URL gambar untuk provider: URL user diteruskan; media WA diunggah
// sementara ke uploader publik (disebut di caption hasil).
export async function providerImageUrl(ctx, media) {
  if (media.via === 'url') return { url: media.url, note: '' };
  let bytes = readBytes(media);
  let mime = media.mimetype;
  // Foto WA besar bikin hasil provider raksasa (removebg live: PNG
  // 16,9 MB dari foto 4000px) dan lambat; kecilkan JPEG >2 MB ke
  // maks 1600px sebelum upload. PNG/WebP dibiarkan (alpha utuh).
  if (bytes.length > 2 * 1048576 && /^image\/jpe?g/i.test(mime || '')) {
    try {
      const meta = await new Bun.Image(bytes).metadata();
      if (meta.width > 1600 || meta.height > 1600) {
        const scale = 1600 / Math.max(meta.width, meta.height);
        bytes = Buffer.from(await new Bun.Image(bytes)
          .resize(Math.round(meta.width * scale), Math.round(meta.height * scale))
          .jpeg({ quality: 88 }).buffer());
        mime = 'image/jpeg';
      }
    } catch { /* pakai aslinya */ }
  }
  const up = await uploadForProvider(bytes, { mime });
  return { url: up.url, note: `\n_(gambar diunggah sementara ke ${up.host} untuk diproses)_` };
}

// Hasil provider gambar: bisa biner langsung atau JSON berisi URL.
export async function sendProviderImage(ctx, provider, path, params, caption) {
  // Provider gambar lambat (removebg live 16 dtk) dan hasilnya bisa
  // besar: timeout 60 dtk, cap ikut config media (default 16 MB).
  const spool = await apiMedia(ctx.net, provider, path, params, {
    maxBytes: ctx.config?.mediaMaxBytes || 16 * 1048576, timeoutMs: 60_000,
  });
  try {
    if (/^image\//i.test(spool.contentType || '')) {
      await ctx.ui.sendMedia(ctx.client, ctx.jid, {
        type: 'image', media: spool.path, mimetype: spool.contentType, caption,
      });
      return;
    }
    let data = null;
    try { data = JSON.parse(readFileSync(spool.path, 'utf8')); } catch { /* bukan JSON */ }
    const url = pickUrl(data);
    if (!url) {
      throw new Error(data?.error || pickText(data) || 'provider tidak mengembalikan gambar');
    }
    await sendApiMedia(ctx, url, { type: 'image', caption });
  } finally { spool.cleanup(); }
}

// Sticker dari provider emoji: spool, normalisasi ke webp 512 lokal.
export async function sendProviderSticker(ctx, path, params) {
  const spool = await apiMedia(ctx.net, 'nexray', path, params, { maxBytes: IMG_MAX, timeoutMs: 30_000 });
  let inputPath = spool.path;
  let extra = null;
  try {
    if (!/^image\//i.test(spool.contentType || '')) {
      let data = null;
      try { data = JSON.parse(readFileSync(spool.path, 'utf8')); } catch { /* bukan JSON */ }
      const url = pickUrl(data);
      if (!url) {
        // emojimix live 2026-12-28: 500 {status:false,error:"Tenor API
        // error: 403"} — tampilkan sebab aslinya, jangan mengarang.
        throw new Error(data?.error || pickText(data) || 'provider tidak mengembalikan gambar');
      }
      extra = await ctx.net.spool(url, { maxBytes: IMG_MAX });
      inputPath = extra.path;
    }
    const outPath = ctx.net.tmpPath('.webp');
    try {
      await new Bun.Image(readFileSync(inputPath)).resize(512, 512).webp().write(outPath);
      await ctx.ui.sendMedia(ctx.client, ctx.jid, {
        type: 'sticker', media: outPath, mimetype: 'image/webp',
      });
    } finally { rmSync(outPath, { force: true }); }
  } finally { spool.cleanup(); extra?.cleanup(); }
}

// Nomor target cekwa/cekstatus: argumen / mention / reply (seperti
// extractNumber roccky_bot). LID tidak ditebak jadi nomor telepon.
export function targetNumber(ctx) {
  const fromArg = ctx.text.trim().split(/\s+/)[0]?.replace(/\D/g, '');
  if (fromArg && fromArg.length >= 8) return fromArg;
  const mention = ctx.mentions?.[0];
  if (mention?.endsWith('@s.whatsapp.net')) return numOf(mention);
  if (ctx.quotedSender?.endsWith('@s.whatsapp.net')) return numOf(ctx.quotedSender);
  return '';
}

export const IMAGE_PROVIDER = {
  blurface: ['nexray', 'tools/blurface', '🫥 Wajah diburamkan.'],
  colorize: ['nexray', 'tools/colorize', '🎨 Foto diwarnai.'],
  removebg: ['nexray', 'tools/removebg', '✂️ Background dihapus.'],
  removewm: ['nexray', 'tools/dewatermark', '🧽 Watermark dihapus.'],
};
// Remap live 2026-12-28 ke nexray (docs /category/stalker): ff =
// stalker/freefire?uid=, roblox param username (bukan user). Discord
// TIDAK ada di nexray -> dcstalk providerDown jujur, tanpa network.
// Bukti: tt/roblox 200 bentuk asli di fixture; ig 429 & ff 405 dari
// upstream nexray (endpoint ada, parser toleran + error jujur).
export const STALK = {
  ffstalk: ['stalker/freefire', 'uid', '16207002'],
  igstalk: ['stalker/instagram', 'username', 'instagram'],
  robloxstalk: ['stalker/roblox', 'username', 'builderman'],
  ttstalk: ['stalker/tiktok', 'username', 'khaby.lame'],
};

// Format hasil stalk nexray -> {title, body, thumb}. Diekspor untuk
// tes parser offline (fixture bentuk asli di test/fixtures/tools-ai/).
export function formatStalk(command, r, fmtNum = (n) => (Number.isFinite(Number(n)) ? Number(n).toLocaleString('id-ID') : '-')) {
  let title = '';
  let lines = [];
  let thumb = '';
  if (command === 'ffstalk') {
    const b = r.basicinfo || r.basicInfo || r;
    const clan = r.clanbasicinfo || r.clanBasicInfo || {};
    title = clean(b.nickname || b.name, 60) || 'Free Fire';
    lines = [`🗒️ *FREE FIRE*`, `Nickname: ${clean(b.nickname || b.name, 60) || '-'}`,
      `Region: ${clean(b.region, 30) || '-'}`,
      `Level: ${fmtNum(b.level)} (${fmtNum(b.exp)} EXP)`,
      `Liked: ${fmtNum(b.liked ?? b.likes)}`];
    if (clan.clanname) {
      lines.push('', `👥 *Clan* ${clean(clan.clanname, 60)}`,
        `Level clan: ${fmtNum(clan.clanlevel)} • Anggota: ${fmtNum(clan.membernum)}/${fmtNum(clan.capacity)}`);
    }
  } else if (command === 'igstalk') {
    const followers = r.followers ?? r.followers_count ?? r.follower_count;
    const following = r.following ?? r.following_count ?? r.follows_count;
    const posts = r.posts ?? r.posts_count ?? r.media_count;
    title = clean(r.name || r.full_name, 60) || `@${clean(r.username, 40)}`;
    lines = [`🗒️ *INSTAGRAM* @${clean(r.username, 40)}${(r.verified || r.is_verified) ? ' ✅' : ''}`,
      `Nama: ${clean(r.name || r.full_name, 80) || '-'}`,
      `Followers: ${fmtNum(followers)} • Following: ${fmtNum(following)} • Posts: ${fmtNum(posts)}`];
    if (r.bio || r.biography) lines.push('', clean(r.bio || r.biography, 300));
    thumb = r.profile_pic || r.profile_pic_url || r.avatar || '';
  } else if (command === 'robloxstalk') {
    const b = r.basic || {};
    const s = r.social || {};
    title = clean(b.displayName || b.name, 60) || 'Roblox';
    lines = [`🗒️ *ROBLOX*`, `Name: ${clean(b.name, 60) || '-'}`,
      `Display name: ${clean(b.displayName, 60) || '-'}${b.hasVerifiedBadge ? ' ✅' : ''}`,
      `Banned: ${b.isBanned ? 'ya' : 'tidak'}`];
    if (b.created) lines.push(`Dibuat: ${clean(String(b.created).slice(0, 10), 20)}`);
    lines.push(`Friends: ${fmtNum(s.friends?.count)} • Followers: ${fmtNum(s.followers?.count)} • Following: ${fmtNum(s.following?.count)}`);
    thumb = r.avatar?.headshot?.data?.[0]?.imageUrl || '';
  } else { // ttstalk — bentuk asli nexray: name/verified/stats{likes,videos}
    const s = r.stats || {};
    const verified = r.verified === true || r.is_verified === true
      || /^verified$/i.test(String(r.verified || ''));
    // Upstream pernah memberi raw_likes negatif (live khaby.lame):
    // tampilkan '-' daripada angka mustahil.
    const rawLikes = s.raw_likes ?? s.likes ?? s.heart;
    const likes = Number(rawLikes) >= 0 ? rawLikes : null;
    const videos = s.raw_videos ?? s.videos ?? s.video;
    title = clean(r.name || r.nickname, 60) || `@${clean(r.username, 40)}`;
    lines = [`🗒️ *TIKTOK* @${clean(r.username, 40)}${verified ? ' ✅' : ''}`,
      `Nama: ${clean(r.name || r.nickname, 80) || '-'}`,
      `Followers: ${fmtNum(s.raw_followers ?? s.followers)} • Following: ${fmtNum(s.raw_following ?? s.following)}`,
      `Likes: ${fmtNum(likes)} • Video: ${fmtNum(videos)}`];
    if (r.bio) lines.push('', clean(String(r.bio).replace(/\\n/g, '\n'), 300));
    thumb = r.avatar || '';
  }
  return { title, body: lines.join('\n'), thumb };
}

// Handler blurface/colorize/removebg/removewm (data-driven
// IMAGE_PROVIDER), persis blok tools-extra.js lama.
export async function runImageProviderCommand(ctx) {
  const { command } = ctx;
  const send = (content, opts) => ctx.client.message.send(ctx.jid, content, opts);
  // --- Gambar via provider (blurface/colorize/removebg/removewm) -----
  if (IMAGE_PROVIDER[command]) {
    if (command === 'removewm' && await ctx.premiumGate(send)) return;
    const media = await resolveMedia(ctx, { kinds: ['imageMessage', 'stickerMessage'], maxBytes: IMG_MAX });
    if (!media) {
      await send(`Kirim/reply gambar atau beri URL: ${prefix}${command} <url gambar>`);
      return;
    }
    try {
      const { url, note } = await providerImageUrl(ctx, media);
      const [provider, path, caption] = IMAGE_PROVIDER[command];
      await sendProviderImage(ctx, provider, path, { url }, caption + note);
    } finally { media.cleanup(); }
    return;
  }
}

// Handler dcstalk/ffstalk/igstalk/robloxstalk/ttstalk (data-driven
// STALK + formatStalk), persis blok tools-extra.js lama.
export async function runStalkCommand(ctx) {
  const { client, jid, command, text, net, ui, prefix } = ctx;
  const send = (content, opts) => client.message.send(jid, content, opts);
  const arg = text.trim();
  const args = arg.split(/\s+/).filter(Boolean);
  // --- Stalker publik (premium, data publik ringkas) -------------------------
  if (command === 'dcstalk') {
    // zenzxz mati & nexray tidak punya stalker discord (docs live
    // 2026-12-28): jujur down, jangan pura-pura memproses.
    await send(providerDownError('dcstalk').message);
    return;
  }
  if (STALK[command]) {
    if (await ctx.premiumGate(send)) return;
    const [path, param, example] = STALK[command];
    const value = (args[0] || '').replace(/^@/, '');
    if (!value) { await send(`Pakai: ${prefix}${command} ${example}`); return; }
    const data = await apiJson(net, 'nexray', path, { [param]: value },
      { timeoutMs: 20_000 });
    const r = data?.result;
    if (!r || data?.status === false) {
      await send('❌ Data tidak ditemukan / provider gagal. Coba lagi nanti.');
      return;
    }
    const { title, body, thumb } = formatStalk(command, r, ctx.fmt.num);
    if (thumb && isHttpUrl(thumb)) {
      await ui.sendCard(client, jid, { title, body, thumbnailUrl: thumb, net });
    } else await send(body);
    return;
  }
}
