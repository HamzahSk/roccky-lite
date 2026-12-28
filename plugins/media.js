// commands: dl, sticker, vn, ptv, doc, audio, video, img
// category: media
// description: download media dari URL langsung, sticker, voice note, video bulat, dokumen, audio, video, gambar
// Media selalu lewat spool disk (ctx.net.spool, cap config.mediaMaxBytes)
// dan dikirim dari path via ctx.ui.sendMedia — tidak ada Buffer utuh
// untuk file besar. Sticker memakai Bun.Image bawaan runtime
// (resize+webp), tanpa sharp. Audio/VN disiapkan lib/audio.js via
// sendMedia: sniff magic bytes, VN non-Opus dikonversi OGG/Opus
// (ffmpeg statis unduh sekali), mimetype selalu akurat.
import { rmSync } from 'node:fs';

const TYPE_BY_MIME = [
  [/^image\//, 'image'], [/^video\//, 'video'], [/^audio\//, 'audio'],
];
// Server sering menyajikan octet-stream; tebak mimetype dari ekstensi.
const MIME_BY_EXT = {
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.opus': 'audio/ogg; codecs=opus',
  '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.aac': 'audio/aac',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
};
const extOf = (url, contentType) => {
  const fromUrl = new URL(url).pathname.match(/\.[a-z0-9]{2,5}$/i)?.[0];
  if (fromUrl) return fromUrl.toLowerCase();
  const sub = (contentType || '').split('/')[1]?.split(';')[0];
  return sub ? `.${sub.replace('jpeg', 'jpg')}` : '';
};
const mimeOf = (url, contentType) => {
  const ct = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (ct && ct !== 'application/octet-stream' && ct !== 'binary/octet-stream') {
    // VN WhatsApp memakai ogg/opus; samakan labelnya agar render VN.
    return ct === 'audio/ogg' ? 'audio/ogg; codecs=opus' : ct;
  }
  return MIME_BY_EXT[extOf(url, '')] || '';
};
const fileNameOf = (url, contentType) => {
  let base = '';
  try { base = decodeURIComponent(new URL(url).pathname.split('/').pop() || ''); }
  catch { base = ''; }
  base = base.replace(/[^\w.\- ]+/g, '_').slice(0, 80);
  return base.includes('.') ? base : `roccky-lite${extOf(url, contentType)}`;
};

// Command media bertipe tetap: expect = pola mimetype yang diterima
// (null = apa saja, untuk .doc); captionText = caption dikirim sebagai
// pesan teks terpisah karena proto audio/ptv tidak punya caption.
const TYPED = {
  vn: { type: 'vn', expect: /^audio\//, label: 'audio', captionText: true, hint: '<url audio ogg/mp3>' },
  ptv: { type: 'ptv', expect: /^video\//, label: 'video', captionText: true, hint: '<url video pendek>' },
  doc: { type: 'document', expect: null, label: 'dokumen', hint: '<url file>' },
  audio: { type: 'audio', expect: /^audio\//, label: 'audio', captionText: true, hint: '<url audio>' },
  video: { type: 'video', expect: /^video\//, label: 'video', hint: '<url video>' },
  img: { type: 'image', expect: /^image\//, label: 'gambar', hint: '<url gambar>' },
};

export default {
  commands: ['dl', 'sticker', 'vn', 'ptv', 'doc', 'audio', 'video', 'img'],
  category: 'media',
  async run(ctx) {
    const { client, jid, command, text, net, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const [url, ...rest] = text.trim().split(/\s+/).filter(Boolean);
    const caption = rest.join(' ').trim() || undefined;
    const maxMb = Math.round(ctx.config.mediaMaxBytes / 1048576);

    if (TYPED[command]) {
      const spec = TYPED[command];
      if (!/^https?:\/\//.test(url || '')) {
        await send(`Pakai: ${prefix}${command} ${spec.hint} [caption] (maks ${maxMb} MB)`);
        return;
      }
      const spool = await net.spool(url, { maxBytes: ctx.config.mediaMaxBytes });
      try {
        const mimetype = mimeOf(url, spool.contentType);
        // Audio m4a (FB/IG DASH) sering berlabel video/mp4; sniff byte
        // di sendMedia yang memutuskan, jadi jangan tolak di sini.
        const audioish = spec.expect && (spec.expect.test(mimetype) || mimetype === 'video/mp4');
        if (spec.expect && mimetype && !audioish) {
          await send(`❌ URL itu bukan ${spec.label} (content-type: ${mimetype}). `
            + `Pakai ${prefix}dl atau ${prefix}doc untuk file apa adanya.`);
          return;
        }
        await ui.sendMedia(client, jid, {
          type: spec.type,
          media: spool.path,
          mimetype: mimetype || undefined,
          caption: spec.captionText ? undefined : caption,
          fileName: spec.type === 'document' ? fileNameOf(url, spool.contentType) : undefined,
        });
        if (caption && spec.captionText) await send(caption);
      } finally { spool.cleanup(); }
      return;
    }

    if (command === 'dl') {
      if (!/^https?:\/\//.test(url || '')) {
        await send(`Pakai: ${prefix}dl <url media langsung> (maks ${maxMb} MB)`);
        return;
      }
      const spool = await net.spool(url, { maxBytes: ctx.config.mediaMaxBytes });
      try {
        const mimetype = mimeOf(url, spool.contentType);
        const type = TYPE_BY_MIME.find(([re]) => re.test(mimetype))?.[1] || 'document';
        await ui.sendMedia(client, jid, {
          type,
          media: spool.path,
          mimetype: mimetype || 'application/octet-stream',
          fileName: type === 'document' ? fileNameOf(url, spool.contentType) : undefined,
          caption: caption || (type === 'document' ? undefined : `⬇️ ${(spool.size / 1048576).toFixed(1)} MB`),
        });
      } finally { spool.cleanup(); }
      return;
    }

    if (command === 'sticker') {
      // Sumber: URL gambar, gambar yang di-quote, atau caption di gambar.
      const quoted = ctx.event?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      const direct = ctx.event?.message?.imageMessage;
      let inputPath = null;
      let cleanup = () => {};
      if (/^https?:\/\//.test(url || '')) {
        const spool = await net.spool(url, { maxBytes: 5 * 1048576 });
        inputPath = spool.path;
        cleanup = () => spool.cleanup();
      } else if (quoted?.imageMessage || direct) {
        inputPath = net.tmpPath('.img');
        cleanup = () => rmSync(inputPath, { force: true });
        await client.message.downloadToFile(
          direct ? ctx.event : { imageMessage: quoted.imageMessage }, inputPath,
          { maxBytes: 5 * 1048576 });
      } else {
        await send(`Pakai: ${prefix}sticker <url gambar>, atau reply gambar dengan ${prefix}sticker`);
        return;
      }
      const outPath = net.tmpPath('.webp');
      try {
        const image = new Bun.Image(await Bun.file(inputPath).arrayBuffer());
        const meta = await image.metadata();
        if (!meta.width || meta.width > 4096 || meta.height > 4096) {
          await send('Gambar terlalu besar untuk sticker (maks 4096×4096).');
          return;
        }
        await new Bun.Image(await Bun.file(inputPath).arrayBuffer())
          .resize(512, 512).webp().write(outPath);
        await ui.sendMedia(client, jid, { type: 'sticker', media: outPath, mimetype: 'image/webp' });
      } finally {
        cleanup();
        rmSync(outPath, { force: true });
      }
    }
  },
};
