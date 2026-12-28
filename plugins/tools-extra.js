// commands: blurface, cekstatus, cekwa, ocr, colorize, emojito, emojimix, hd, imagetools, imgedit, gallery, pinterestimg, redditimg, twitterimg, ytthumb, inviteinfo, morse, dmorse, channelid, removebg, removewm, qr2text, ssweb, sfileupl, dcstalk, ffstalk, igstalk, robloxstalk, ttstalk, tourl, toimage, tovn
// category: tools
// description: edit/OCR/HD gambar, galeri, stalk publik, cek WA/status/grup/channel, morse, upload URL
// Port FETCH roccky_bot plugins/tools/* (tanpa mlstalk rusak & tanpa
// ffmpeg: sound-effect/tovideo/toaudio/swm tidak diport; toimage bisa
// lokal via Bun.Image webp->png, tovn hanya audio->VN tanpa transcode).
// Provider publik (diremap live 2026-12-28: zenzxz/deline mati,
// nexray pindah api.nexray.loc.cc, faa hdvid 404 -> nexray hdvideo,
// dcstalk tidak ada penggantinya -> providerDown jujur) via
// lib/apis.js + iLoveIMG/ImageTools.org/sfile guest. Gambar reply/
// caption diunggah sementara ke catbox.moe (cadangan qu.ax, uguu.se) agar
// provider bisa mengambilnya; URL gambar diteruskan apa adanya.
// removewm + stalk + hd-video premium (sama seperti roccky_bot).
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { apiJson, apiMedia, pickText, pickUrl, sendApiMedia } from '../lib/apis.js';
import { providerDownError } from '../lib/errors.js';
import {
  LOCAL_OPS, UPLOAD_ORDER, decodeMorse, detectType, encodeMorse, extractImages,
  imageToolsCatalog, imageToolsPlatform, iloveimgUpscale,
  normalizeMultiplier, searchImageTools, sfileUpload,
  uploadForProvider, youtubeThumbnail,
} from '../lib/scrapers-lite/tools.js';

const IMG_MAX = 8 * 1048576;
const numOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const fmtNum = (n) => (Number.isFinite(Number(n)) ? Number(n).toLocaleString('id-ID') : '-');
const clean = (v, max = 300) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const isHttpUrl = (v) => /^https?:\/\/[^\s<>]+$/i.test(v || '');
const urlIn = (text) => String(text || '').match(/https?:\/\/[^\s<>]+/i)?.[0]?.replace(/[),.!?]+$/, '') || '';

async function isPremium(ctx) {
  if (ctx.isOwner) return true;
  try {
    const u = await ctx.db.users.get(ctx.senderAlt || ctx.sender);
    return Boolean(u?.premium || u?.premiumUntil > Date.now());
  } catch { return false; }
}
const premiumGate = async (ctx, send) => {
  if (await isPremium(ctx)) return false;
  await send(`⭐ Fitur ini khusus premium. Ketik ${ctx.prefix}buyprem untuk info.`);
  return true;
};

// Media masuk: caption command / reply (quote) / URL di teks.
// Return { path, cleanup, mimetype, fileName, size, via } atau null.
const MEDIA_KEYS = ['imageMessage', 'videoMessage', 'audioMessage', 'stickerMessage', 'documentMessage'];
function mediaOf(message) {
  for (const key of MEDIA_KEYS) {
    if (message?.[key]) return { key, msg: message[key] };
  }
  return null;
}
async function resolveMedia(ctx, { kinds, maxBytes, allowUrl = true } = {}) {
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
const readBytes = (media) => readFileSync(media.path);

// URL gambar untuk provider: URL user diteruskan; media WA diunggah
// sementara ke uploader publik (disebut di caption hasil).
async function providerImageUrl(ctx, media) {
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
async function sendProviderImage(ctx, provider, path, params, caption) {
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
async function sendProviderSticker(ctx, path, params) {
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
function targetNumber(ctx) {
  const fromArg = ctx.text.trim().split(/\s+/)[0]?.replace(/\D/g, '');
  if (fromArg && fromArg.length >= 8) return fromArg;
  const mention = ctx.mentions?.[0];
  if (mention?.endsWith('@s.whatsapp.net')) return numOf(mention);
  if (ctx.quotedSender?.endsWith('@s.whatsapp.net')) return numOf(ctx.quotedSender);
  return '';
}

const IMAGE_PROVIDER = {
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
const STALK = {
  ffstalk: ['stalker/freefire', 'uid', '16207002'],
  igstalk: ['stalker/instagram', 'username', 'instagram'],
  robloxstalk: ['stalker/roblox', 'username', 'builderman'],
  ttstalk: ['stalker/tiktok', 'username', 'khaby.lame'],
};

// Format hasil stalk nexray -> {title, body, thumb}. Diekspor untuk
// tes parser offline (fixture bentuk asli di test/fixtures/tools-ai/).
export function formatStalk(command, r) {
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

export default {
  commands: [
    'blurface', 'cekstatus', 'cekwa', 'ocr', 'colorize', 'emojito',
    'emojimix', 'hd', 'imagetools', 'imgedit', 'gallery', 'pinterestimg',
    'redditimg', 'twitterimg', 'ytthumb', 'inviteinfo', 'morse', 'dmorse',
    'channelid', 'removebg', 'removewm', 'qr2text', 'ssweb', 'sfileupl',
    'dcstalk', 'ffstalk', 'igstalk', 'robloxstalk', 'ttstalk', 'tourl',
    'toimage', 'tovn',
  ],
  category: 'tools',
  async run(ctx) {
    const { client, jid, command, text, net, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const args = arg.split(/\s+/).filter(Boolean);

    // --- Morse lokal ---------------------------------------------------
    if (command === 'morse' || command === 'dmorse') {
      const quotedText = ctx.event?.message?.extendedTextMessage?.contextInfo
        ?.quotedMessage?.conversation || '';
      const input = arg || quotedText;
      if (!input) {
        await send(command === 'morse'
          ? `Pakai: ${prefix}morse halo dunia`
          : `Pakai: ${prefix}dmorse •••• •–•• –––`);
        return;
      }
      await send(command === 'morse' ? encodeMorse(input.slice(0, 500)) : decodeMorse(input.slice(0, 2000)));
      return;
    }

    // --- Emoji ----------------------------------------------------------
    if (command === 'emojito') {
      if (!args[0]) { await send(`Pakai: ${prefix}emojito 😁`); return; }
      await sendProviderSticker(ctx, 'tools/emojigif', { emoji: args[0] });
      return;
    }
    if (command === 'emojimix') {
      const [emoji1, emoji2] = arg.split('+').map((s) => s.trim());
      if (!emoji1 || !emoji2) { await send(`Pakai: ${prefix}emojimix 😁+😆`); return; }
      await sendProviderSticker(ctx, 'tools/emojimix', { emoji1, emoji2 });
      return;
    }

    // --- Gambar via provider (blurface/colorize/removebg/removewm) -----
    if (IMAGE_PROVIDER[command]) {
      if (command === 'removewm' && await premiumGate(ctx, send)) return;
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

    // --- OCR / QR --------------------------------------------------------
    if (command === 'ocr' || command === 'qr2text') {
      const media = await resolveMedia(ctx, { kinds: ['imageMessage', 'stickerMessage'], maxBytes: IMG_MAX });
      if (!media) {
        await send(`Kirim/reply gambar atau beri URL: ${prefix}${command} <url gambar>`);
        return;
      }
      try {
        const { url } = await providerImageUrl(ctx, media);
        const data = command === 'ocr'
          ? await apiJson(net, 'nexray', 'tools/ocr', { url }, { timeoutMs: 30_000 })
          : await apiJson(net, 'faa', 'qr-detect', { url }, { timeoutMs: 20_000 });
        const result = command === 'ocr'
          ? (data?.result?.text || pickText(data?.result))
          : (typeof data?.result === 'string' ? data.result : pickText(data));
        if (!result || data?.status === false) {
          await send(command === 'ocr' ? '❌ Teks tidak terbaca dari gambar.' : '❌ QR tidak terbaca dari gambar.');
          return;
        }
        await send(`${command === 'ocr' ? '🔎 *OCR*' : '🔳 *Isi QR*'}\n${clean(result, 3000)}`);
      } finally { media.cleanup(); }
      return;
    }

    // --- HD: gambar iLoveIMG guest, video faa (premium) -----------------
    if (command === 'hd') {
      const media = await resolveMedia(ctx, {
        kinds: ['imageMessage', 'videoMessage', 'stickerMessage'],
        maxBytes: Math.min(ctx.config.mediaMaxBytes, 16 * 1048576),
      });
      if (!media) {
        await send(`Kirim/reply gambar dengan caption ${prefix}hd [2|4], atau ${prefix}hd <url gambar>`);
        return;
      }
      try {
        const isVideo = media.key === 'videoMessage' || /^video\//.test(media.mimetype);
        if (isVideo) {
          if (await premiumGate(ctx, send)) return;
          const { url, note } = await providerImageUrl(ctx, media);
          // faa hdvid 404 live 2026-12-28; pengganti nexray tools/hdvideo.
          const data = await apiJson(net, 'nexray', 'tools/hdvideo', { url },
            { timeoutMs: 60_000 });
          const out = data?.result?.download_url || pickUrl(data);
          if (!out) throw new Error('provider HD video tidak mengembalikan hasil');
          await sendApiMedia(ctx, out, { type: 'video', caption: `✅ Video HD.${note}` });
          return;
        }
        const scaleArg = args.find((a) => !isHttpUrl(a));
        const multiplier = normalizeMultiplier(scaleArg || 2);
        const result = await iloveimgUpscale(readBytes(media), {
          multiplier, mime: media.mimetype,
          maxDownloadBytes: ctx.config.mediaMaxBytes,
        });
        const outPath = net.tmpPath('.img');
        try {
          writeFileSync(outPath, result.bytes);
          await ui.sendMedia(client, jid, {
            type: 'image', media: outPath,
            mimetype: result.contentType || 'image/jpeg',
            caption: `✅ Gambar ditingkatkan ke HD ${multiplier}x (iLoveIMG).`,
          });
        } finally { rmSync(outPath, { force: true }); }
      } finally { media.cleanup(); }
      return;
    }

    // --- ImageTools katalog ----------------------------------------------
    if (command === 'imagetools') {
      const catalog = imageToolsCatalog();
      const [first = '', ...rest] = args;
      const lower = first.toLowerCase();
      const query = rest.join(' ');
      if (!first || ['help', 'bantuan'].includes(lower)) {
        await send('🖼️ *ImageTools.org*\n49 tool • 6 kategori • 21 halaman konversi.\n\n'
          + `• ${prefix}imagetools kategori\n• ${prefix}imagetools <kategori>\n`
          + `• ${prefix}imagetools cari <kata>\n• ${prefix}imagetools info <slug>\n`
          + `• ${prefix}imagetools formats | all\n\n`
          + `• ${prefix}imgedit <tool> — edit lokal: ${LOCAL_OPS.join(', ')}\n`
          + `• ${prefix}gallery <url> [--page 2|--send 1,3]\n`
          + `• ${prefix}ytthumb <url|id> [max|sd|hq|mq|default|list]`);
        return;
      }
      if (['kategori', 'categories', 'list'].includes(lower)) {
        await send('🖼️ *Kategori ImageTools*\n'
          + catalog.categories.map((c) => `• ${c.id} — ${c.name} (${c.count})`).join('\n'));
        return;
      }
      if (['format', 'formats', 'konversi'].includes(lower)) {
        await send('🖼️ *21 halaman konversi*\n'
          + catalog.convertPages.map((p) => `• ${p.slug}: ${p.url}`).join('\n'));
        return;
      }
      if (['all', 'tools', 'semua'].includes(lower)) {
        await send('🖼️ *49 tool ImageTools* ([lokal] = bisa di bot lite)\n'
          + catalog.categories.map((c) => `*${c.id}* (${c.count}): `
            + catalog.tools.filter((t) => t.category === c.id)
              .map((t) => t.slug + (t.local ? ' [lokal]' : '')).join(', ')).join('\n'));
        return;
      }
      if (['cari', 'search'].includes(lower)) {
        if (!query) { await send(`Contoh: ${prefix}imagetools cari resize`); return; }
        const found = searchImageTools(query);
        await send(found.length
          ? `🖼️ *Hasil: ${clean(query, 60)}* (${found.length})\n`
            + found.map((t) => `• ${t.slug} — ${t.name}${t.local ? ' [lokal]' : t.downloader ? ' [unduh]' : ' [web]'}`).join('\n')
          : 'Tool tidak ditemukan. Coba kata lain atau lihat kategori.');
        return;
      }
      const category = catalog.categories.find((c) => c.id === lower);
      if (category && lower !== 'info') {
        await send(`🖼️ *${category.name}* (${category.count})\n`
          + catalog.tools.filter((t) => t.category === category.id)
            .map((t) => `• ${t.slug} — ${t.name}${t.local ? ' [lokal]' : t.downloader ? ' [unduh]' : ' [web]'}`).join('\n'));
        return;
      }
      const slug = (lower === 'info' ? query : first).toLowerCase().replace(/_/g, '-');
      const tool = catalog.tools.find((t) => t.slug === slug);
      if (!tool) {
        await send(`Tool "${clean(slug, 60)}" tidak ditemukan. Gunakan ${prefix}imagetools cari <kata>.`);
        return;
      }
      await send([`🖼️ *${tool.name}*`, `Slug: ${tool.slug}`,
        `Kategori: ${tool.categoryName}`,
        `Status: ${tool.local ? `lokal di bot (${prefix}imgedit ${tool.slug})` : tool.downloader ? 'unduhan via command galeri/ytthumb' : 'hanya di web (tidak lokal di lite)'}`,
        tool.url].join('\n'));
      return;
    }

    // --- Edit gambar lokal (Bun.Image, subset jujur) ----------------------
    if (command === 'imgedit') {
      const [opRaw = '', ...tokens] = args;
      const op = opRaw.toLowerCase();
      if (!op || ['help', 'bantuan', 'list'].includes(op)) {
        await send('🖼️ *Edit gambar lokal* (Bun.Image)\nKirim/reply gambar:\n'
          + `${prefix}imgedit resize 800x600\n${prefix}imgedit rotate 90\n`
          + `${prefix}imgedit grayscale | flip | flop\n`
          + `${prefix}imgedit brightness 1.2 | saturation 0.5\n`
          + `${prefix}imgedit convert png|jpg|webp|avif\n`
          + `${prefix}imgedit compress 70 (kualitas JPEG)\n`
          + `${prefix}imgedit strip-metadata\nMaks 8 MB.`);
        return;
      }
      if (!LOCAL_OPS.includes(op)) {
        await send(`Tool "${clean(op, 40)}" tidak tersedia lokal di lite. Yang bisa: ${LOCAL_OPS.join(', ')}. `
          + `Katalog web: ${prefix}imagetools info ${clean(op, 40)}`);
        return;
      }
      const media = await resolveMedia(ctx, { kinds: ['imageMessage', 'stickerMessage'], maxBytes: IMG_MAX });
      if (!media) { await send(`Kirim/reply gambar dengan ${prefix}imgedit ${op}.`); return; }
      try {
        const bytes = readBytes(media);
        const meta = await new Bun.Image(bytes).metadata();
        if (!meta.width || meta.width > 4096 || meta.height > 4096) {
          await send('Gambar terlalu besar untuk diedit lokal (maks 4096×4096).');
          return;
        }
        let image = new Bun.Image(bytes);
        let format = 'png';
        let mime = 'image/png';
        if (op === 'resize') {
          const m = (tokens[0] || '').match(/^(\d{1,4})x(\d{1,4})$/i);
          if (!m) { await send(`Pakai: ${prefix}imgedit resize 800x600`); return; }
          image = image.resize(Math.min(4096, +m[1]), Math.min(4096, +m[2]));
        } else if (op === 'rotate') {
          const deg = Number(tokens[0]);
          if (![90, 180, 270, -90].includes(deg)) { await send(`Pakai: ${prefix}imgedit rotate 90|180|270`); return; }
          image = image.rotate(deg);
        } else if (op === 'flip') image = image.flip();
        else if (op === 'flop') image = image.flop();
        else if (op === 'grayscale') image = image.modulate({ saturation: 0 });
        else if (op === 'brightness' || op === 'saturation') {
          const value = Number(tokens[0]);
          if (!Number.isFinite(value) || value < 0 || value > 3) {
            await send(`Pakai: ${prefix}imgedit ${op} 0.5–2 (1 = normal)`); return;
          }
          image = image.modulate({ [op]: value });
        } else if (op === 'convert') {
          format = (tokens[0] || '').toLowerCase().replace('jpeg', 'jpg');
          if (!['png', 'jpg', 'webp', 'avif'].includes(format)) {
            await send(`Pakai: ${prefix}imgedit convert png|jpg|webp|avif`); return;
          }
          mime = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' }[format];
          image = format === 'jpg' ? image.jpeg() : image[format]();
        } else if (op === 'compress') {
          const quality = Math.max(10, Math.min(95, Number(tokens[0]) || 70));
          format = 'jpg'; mime = 'image/jpeg';
          image = image.jpeg({ quality });
        }
        // strip-metadata = encode ulang PNG (metadata lama tidak ikut).
        const outPath = net.tmpPath(`.${format}`);
        try {
          await image.write(outPath);
          const outMeta = await new Bun.Image(readFileSync(outPath)).metadata().catch(() => ({}));
          await ui.sendMedia(client, jid, {
            type: 'image', media: outPath, mimetype: mime,
            caption: `✅ ${op}${outMeta.width ? ` • ${outMeta.width}×${outMeta.height}` : ''}`,
          });
        } finally { rmSync(outPath, { force: true }); }
      } finally { media.cleanup(); }
      return;
    }

    // --- Galeri / platform image downloader -------------------------------
    if (['gallery', 'pinterestimg', 'redditimg', 'twitterimg'].includes(command)) {
      const platform = { gallery: 'gallery', pinterestimg: 'pinterest', redditimg: 'reddit', twitterimg: 'twitter' }[command];
      const url = urlIn(arg)
        || urlIn(ctx.event?.message?.extendedTextMessage?.contextInfo?.quotedMessage?.conversation);
      if (!url) {
        await send(`Pakai: ${prefix}${command} <url> [--page 2|--send 1,3] (maks 3 gambar terkirim)`);
        return;
      }
      if (platform !== 'gallery') imageToolsPlatform(url, platform);
      let page = 1;
      const sendIdx = [];
      for (let i = 0; i < args.length; i += 1) {
        const flag = args[i].match(/^--(page|send)(?:=(.*))?$/i);
        if (!flag) continue;
        const value = flag[2] ?? args[i + 1];
        if (flag[1].toLowerCase() === 'page') page = Math.max(1, Math.min(1000, Number(value) || 1));
        else {
          for (const part of String(value || '1').split(',')) {
            const [a, b = a] = part.split('-').map(Number);
            for (let n = a; n <= b && sendIdx.length < 3; n += 1) {
              if (n >= 1 && !sendIdx.includes(n)) sendIdx.push(n);
            }
          }
        }
      }
      const result = await extractImages(net, url);
      if (!result.images.length) {
        await send('❌ Tidak ada gambar yang bisa diekstrak dari URL ini.');
        return;
      }
      if (sendIdx.length) {
        const failed = [];
        for (const index of sendIdx) {
          const image = result.images.find((im) => im.index === index);
          if (!image) { failed.push(`#${index}`); continue; }
          try {
            await sendApiMedia(ctx, image.url, {
              type: 'image',
              caption: `🖼️ #${image.index}${image.filename ? ` • ${clean(image.filename, 80)}` : ''}`,
            });
          } catch { failed.push(`#${index}`); }
        }
        if (failed.length) await send(`⚠️ Gagal mengunduh ${failed.join(', ')}. URL mungkin kedaluwarsa.`);
        return;
      }
      const pageSize = 10;
      const pages = Math.ceil(result.images.length / pageSize);
      if (page > pages) { await send(`❌ Halaman tidak tersedia. Total ${pages} halaman.`); return; }
      const items = result.images.slice((page - 1) * pageSize, page * pageSize);
      await ui.sendList(client, jid, {
        text: `🖼️ *Galeri* ${clean(result.title, 80) || 'Tanpa judul'}\n`
          + `Total: ${result.total} • Halaman ${page}/${pages}\n\n`
          + items.map((im) => `#${im.index} ${clean(im.filename, 60) || 'Gambar'}\n${im.url}`).join('\n\n')
          + `\n\nKirim manual: ${prefix}${command} ${url} --send ${items[0].index}`,
        buttonTitle: 'Kirim gambar',
        sections: [{
          title: `Halaman ${page}`,
          rows: items.map((im) => ({
            title: `#${im.index} ${clean(im.filename, 40) || 'Gambar'}`,
            description: 'kirim gambar ini',
            id: `${prefix}${command} ${url} --send ${im.index}`,
          })),
        }],
      });
      return;
    }

    // --- YouTube thumbnail --------------------------------------------------
    if (command === 'ytthumb') {
      const input = args.find((a) => !['max', 'sd', 'hq', 'mq', 'default', 'list'].includes(a.toLowerCase()))
        || urlIn(ctx.event?.message?.extendedTextMessage?.contextInfo?.quotedMessage?.conversation);
      if (!input) { await send(`Pakai: ${prefix}ytthumb <url|id> [max|sd|hq|mq|default|list]`); return; }
      const result = youtubeThumbnail(input);
      if (args.some((a) => a.toLowerCase() === 'list')) {
        await send(`🖼️ *YouTube • ${result.videoId}*\n`
          + result.thumbnails.map((t) => `${t.size}: ${t.url}`).join('\n'));
        return;
      }
      const sizeMap = { max: 'maxresdefault', sd: 'sddefault', hq: 'hqdefault', mq: 'mqdefault', default: 'default' };
      const wanted = sizeMap[args.map((a) => a.toLowerCase()).find((a) => sizeMap[a])] || 'maxresdefault';
      const start = result.thumbnails.findIndex((t) => t.size === wanted);
      for (const item of result.thumbnails.slice(start)) {
        try {
          const spool = await net.spool(item.url, { maxBytes: IMG_MAX });
          try {
            if (!/^image\//.test(spool.contentType || '')) throw new Error('bukan gambar');
            await ui.sendMedia(client, jid, {
              type: 'image', media: spool.path, mimetype: spool.contentType,
              caption: `🖼️ YouTube • ${item.size}${item.size !== wanted ? ' (fallback)' : ''}`,
            });
            return;
          } finally { spool.cleanup(); }
        } catch { /* coba ukuran berikutnya */ }
      }
      await send('❌ Thumbnail tidak tersedia. Video mungkin privat/dihapus.');
      return;
    }

    // --- Screenshot web ------------------------------------------------------
    if (command === 'ssweb') {
      const url = urlIn(arg);
      if (!url) { await send(`Pakai: ${prefix}ssweb https://www.npmjs.com/package/baileys/`); return; }
      try {
        const data = await apiJson(net, 'nexray', 'tools/ssweb', { url },
          { timeoutMs: 45_000 });
        const out = data?.result?.url || pickUrl(data);
        if (!out || data?.status === false) throw new Error('provider tidak mengembalikan screenshot');
        await sendApiMedia(ctx, out, { type: 'image', caption: `📸 ${url}` });
      } catch (error) {
        if (error.code !== 'API_MEDIA') throw error;
        await sendProviderImage(ctx, 'nexray', 'tools/ssweb', { url }, `📸 ${url}`);
      }
      return;
    }

    // --- Cek WA / status (WA-native zapo) ------------------------------------
    if (command === 'cekwa' || command === 'cekstatus') {
      const number = targetNumber(ctx);
      if (!number) {
        await send(`Pakai: ${prefix}${command} 6281234567890 (atau mention/reply user)`);
        return;
      }
      if (command === 'cekstatus' && ctx.config.owner && number === ctx.config.owner) {
        await send('❌ Status owner tidak bisa dicek.');
        return;
      }
      const targetJid = `${number}@s.whatsapp.net`;
      if (command === 'cekstatus') {
        if (typeof client.profile?.getStatus !== 'function') {
          await send('❌ Fitur cek status tidak tersedia di client ini.');
          return;
        }
        const { status } = await client.profile.getStatus(targetJid);
        await send(status
          ? `💭 *About @${number}*\n${clean(status, 500)}`
          : `❌ @${number} tidak memasang status/about (atau privasinya tertutup).`,
        { mentions: [targetJid] });
        return;
      }
      // zapo tidak punya onWhatsApp typed: usync contact via lowlevel
      // (bentuk sama dengan Baileys onWhatsApp; contact type in/out).
      if (typeof client.lowlevel?.query !== 'function') {
        await send('❌ Fitur cek WA tidak tersedia di client ini.');
        return;
      }
      const result = await client.lowlevel.query({
        tag: 'iq',
        attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'usync' },
        content: [{
          tag: 'usync',
          attrs: {
            sid: String(Date.now()), index: '0', last: 'true',
            mode: 'query', context: 'interactive',
          },
          content: [
            { tag: 'query', attrs: {}, content: [{ tag: 'contact', attrs: {} }] },
            { tag: 'list', attrs: {}, content: [{ tag: 'user', attrs: { jid: targetJid } }] },
          ],
        }],
      }, 15_000);
      const find = (node, tag) => (Array.isArray(node?.content)
        ? node.content.find((c) => c.tag === tag) : null);
      const user = find(find(find(result, 'usync'), 'list'), 'user');
      const contact = find(user, 'contact');
      if (!contact) throw new Error('server tidak mengembalikan hasil cek WA');
      const exists = contact.attrs?.type !== 'out' && !find(contact, 'error');
      await send(`📱 *CEK WA*\nNomor: ${number}\nStatus: ${exists ? '✅ Terdaftar di WhatsApp' : '❌ Belum terdaftar di WhatsApp'}`);
      return;
    }

    // --- Info link grup / channel ---------------------------------------------
    if (command === 'inviteinfo') {
      const code = (urlIn(arg) || arg).replace(/^https?:\/\/chat\.whatsapp\.com\//i, '')
        .split(/[/?#]/)[0].trim();
      if (!code) { await send(`Pakai: ${prefix}inviteinfo https://chat.whatsapp.com/AbCdEfGhIjK`); return; }
      if (typeof client.group?.queryGroupInviteInfo !== 'function') {
        await send('❌ Fitur info link grup tidak tersedia di client ini.');
        return;
      }
      const meta = await client.group.queryGroupInviteInfo(code);
      const lines = [`👥 *${clean(meta.subject, 100) || 'Grup'}*`];
      if (meta.size != null) lines.push(`Anggota: ${fmtNum(meta.size)}`);
      if (meta.desc) lines.push(`Deskripsi: ${clean(meta.desc, 300)}`);
      if (meta.membershipApprovalEnabled) lines.push('Perlu persetujuan admin untuk bergabung.');
      if (meta.hasPendingMembershipRequest) lines.push('Bot sudah meminta bergabung (menunggu persetujuan).');
      await send(lines.join('\n'));
      return;
    }
    if (command === 'channelid') {
      const code = (urlIn(arg) || arg).match(/\/channel\/([A-Za-z0-9]+)/)?.[1]
        || (/^[A-Za-z0-9]{10,}$/.test(arg) ? arg : '');
      if (!code) {
        await send(`Pakai: ${prefix}channelid https://whatsapp.com/channel/0029VbBeIi33AzNKAeODXg16`);
        return;
      }
      if (typeof client.newsletter?.fetchByInvite !== 'function') {
        await send('❌ Fitur info channel tidak tersedia di client ini.');
        return;
      }
      const meta = await client.newsletter.fetchByInvite(code);
      const lines = [`📢 *${clean(meta.name, 100) || 'Channel'}*`, `ID: ${meta.jid}`];
      if (meta.subscribersCount != null) lines.push(`Pengikut: ${fmtNum(meta.subscribersCount)}`);
      if (meta.state) lines.push(`Status: ${clean(meta.state, 40)}`);
      if (meta.verification) lines.push(`Verifikasi: ${clean(meta.verification, 40)}`);
      if (meta.description) lines.push(clean(meta.description, 300));
      const thumb = meta.preview?.url || meta.picture?.url;
      if (thumb && isHttpUrl(thumb)) {
        await ui.sendCard(client, jid, {
          title: clean(meta.name, 60) || 'Channel', body: lines.join('\n'),
          thumbnailUrl: thumb, net,
        });
      } else await send(lines.join('\n'));
      return;
    }

    // --- Stalker publik (premium, data publik ringkas) -------------------------
    if (command === 'dcstalk') {
      // zenzxz mati & nexray tidak punya stalker discord (docs live
      // 2026-12-28): jujur down, jangan pura-pura memproses.
      await send(providerDownError('dcstalk').message);
      return;
    }
    if (STALK[command]) {
      if (await premiumGate(ctx, send)) return;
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
      const { title, body, thumb } = formatStalk(command, r);
      if (thumb && isHttpUrl(thumb)) {
        await ui.sendCard(client, jid, { title, body, thumbnailUrl: thumb, net });
      } else await send(body);
      return;
    }

    // --- Upload publik: tourl / sfileupl --------------------------------------
    if (command === 'tourl' || command === 'sfileupl') {
      const media = await resolveMedia(ctx, {
        maxBytes: ctx.config.mediaMaxBytes, allowUrl: false,
      });
      if (!media) {
        await send(`Reply/kirim media dengan caption ${prefix}${command}. `
          + '⚠️ File akan diunggah ke layanan publik dan bisa diakses siapa pun yang punya link-nya.');
        return;
      }
      try {
        const bytes = readBytes(media);
        const detected = detectType(bytes);
        const ext = detected?.ext
          || (media.mimetype.split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '') || 'bin';
        const fileName = (media.fileName || `upload_${Date.now()}.${ext}`)
          .replace(/[^\w.\- ]+/g, '_').slice(0, 100);
        if (command === 'sfileupl') {
          const result = await sfileUpload(fileName, bytes, arg || 'ROCCKYREC');
          if (result.status === 'success' && result.share_url) {
            await send(`💾 *Sfile.co*\n${result.share_url}\n`
              + '⚠️ File publik: siapa pun yang punya link ini bisa mengunduhnya.');
          } else if (result.chunk_received) {
            await send('⚠️ File terkirim ke server Sfile (chunk received), tetapi belum ada tautan berbagi, jadi upload belum terkonfirmasi selesai. Coba lagi nanti.');
          } else {
            await send(`❌ ${clean(result.message, 200) || 'Upload Sfile gagal.'}`);
          }
          return;
        }
        // Sekuensial urutan bukti live (catbox > qu.ax > uguu), berhenti
        // di host pertama yang sukses: file tidak disebar ke 3 host.
        let uploaded = null;
        for (const [host, fn] of UPLOAD_ORDER) {
          try {
            const url = await fn(bytes, { mime: media.mimetype, fileName });
            if (isHttpUrl(url)) { uploaded = { host, url: url.trim() }; break; }
          } catch { /* coba host berikutnya */ }
        }
        if (!uploaded) {
          await send('❌ Upload gagal ke semua host (catbox, qu.ax, uguu). Coba lagi nanti.');
          return;
        }
        await send(`💾 *TO URL* (${uploaded.host})\n${uploaded.url}\n`
          + '⚠️ File publik: siapa pun yang punya link ini bisa mengaksesnya.');
      } finally { media.cleanup(); }
      return;
    }

    // --- toimage (webp/sticker -> PNG lokal) / tovn (audio -> VN) --------------
    if (command === 'toimage') {
      const media = await resolveMedia(ctx, {
        kinds: ['imageMessage', 'stickerMessage'], maxBytes: IMG_MAX,
      });
      if (!media) { await send(`Reply sticker/gambar webp dengan ${prefix}toimage, atau beri URL.`); return; }
      try {
        const outPath = net.tmpPath('.png');
        try {
          await new Bun.Image(readBytes(media)).png().write(outPath);
          await ui.sendMedia(client, jid, {
            type: 'image', media: outPath, mimetype: 'image/png', caption: '🖼️ PNG',
          });
        } finally { rmSync(outPath, { force: true }); }
      } finally { media.cleanup(); }
      return;
    }
    if (command === 'tovn') {
      const media = await resolveMedia(ctx, {
        kinds: ['audioMessage', 'videoMessage'],
        maxBytes: ctx.config.mediaMaxBytes, allowUrl: false,
      });
      if (!media) { await send(`Reply audio dengan ${prefix}tovn untuk menjadikannya voice note.`); return; }
      try {
        if (media.key === 'videoMessage' || /^video\//.test(media.mimetype)) {
          await send('❌ Video ke VN butuh transcode ffmpeg (tidak ada di lite). Reply file audio saja.');
          return;
        }
        await ui.sendMedia(client, jid, {
          type: 'vn', media: media.path,
          mimetype: media.mimetype || 'audio/ogg; codecs=opus',
        });
      } finally { media.cleanup(); }
    }
  },
};
