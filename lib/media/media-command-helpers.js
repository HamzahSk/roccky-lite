// Helper bersama plugin download/explore/media (dipecah dari tiga file
// flat lama tahap B2): spool media ke disk lalu kirim via ctx.ui,
// card/list dengan fallback teks, progress job, pilihan nomor explore,
// dan handler yang persis sama antar-platform (sosial, file, sticker
// pack, pin list, media bertipe). Plugin per fitur tetap lazy: file ini
// hanya termuat saat salah satu command-nya pertama dipakai, dan tidak
// mengimpor scraper apa pun.
import { rmSync } from 'node:fs';
import { fmtBytesOrNull, fmtClock } from '../core/format.js';

export const trunc = (s, n) => (String(s || '').length > n ? `${String(s).slice(0, n - 1)}…` : String(s || ''));

// Sama seperti extractUrl/fail di lib/net/scrapers/download/social.js;
// disalin di sini agar plugin tanpa scraper sosial (youtube, loker,
// media) tidak ikut memuat modul scraper besar hanya untuk dua helper.
export const extractUrl = (text) => String(text || '')
  .match(/https?:\/\/[^\s<>"']+/)?.[0].replace(/[),.!?;]+$/, '') || null;
export function fail(message, detail) {
  const err = Object.assign(new Error(message), { userError: true });
  if (detail) err.detail = String(detail).slice(0, 500);
  return err;
}

function createSender(ctx, { footer, fallbackLabel, defaultCardTitle, jobMode }) {
  const { client, jid, net, ui } = ctx;
  const send = (content, opts) => client.message.send(jid, content, opts);

  // Spool URL media lalu kirim; return ukuran byte terkirim.
  async function sendUrl(url, { type, caption, fileName, seconds } = {}) {
    const spool = await net.spool(url, { maxBytes: ctx.config.mediaMaxBytes, timeoutMs: 60_000 });
    try {
      const ct = spool.contentType || '';
      const kind = type || (/^image\//.test(ct) ? 'image' : /^video\//.test(ct) ? 'video'
        : /^audio\//.test(ct) ? 'audio' : 'document');
      await ui.sendMedia(client, jid, {
        type: kind, media: spool.path, mimetype: ct || undefined,
        caption: ['image', 'video', 'document'].includes(kind) ? caption : undefined,
        fileName: kind === 'document' ? fileName : undefined, seconds,
      });
      return spool.size;
    } finally { spool.cleanup(); }
  }
  // Banyak foto/video: album (spool semua, cap 10), caption di item pertama.
  async function sendMediaList(media, caption) {
    const items = media.slice(0, 10);
    if (items.length === 1) return sendUrl(items[0].url, { type: items[0].type, caption });
    const spools = [];
    try {
      for (const item of items) {
        spools.push(await net.spool(item.url, { maxBytes: ctx.config.mediaMaxBytes, timeoutMs: 60_000 }));
      }
      await ui.sendAlbum(client, jid, spools.map((spool, i) => ({
        type: items[i].type === 'video' ? 'video' : 'image',
        media: spool.path, mimetype: spool.contentType || undefined,
        gifPlayback: items[i].gif || undefined,
        caption: i === 0 ? caption : undefined,
      })));
      return spools.reduce((a, s) => a + s.size, 0);
    } finally { spools.forEach((s) => s.cleanup()); }
  }
  const sendAlbumUrls = (urls, caption) => sendMediaList(
    urls.map((url) => ({ type: 'image', url })), caption);
  // Card info + tombol; body selalu memuat fallback teks manual.
  async function card({ title, lines = [], thumbnailUrl, buttons = [] }) {
    const fallback = buttons.map((b, i) => `${i + 1}. ${b.text} — ketik ${b.id}`);
    const body = [...lines.filter(Boolean),
      ...(fallback.length ? ['', fallbackLabel, ...fallback] : [])].join('\n');
    await ui.sendCard(client, jid, {
      title: trunc(title || defaultCardTitle, 60), body, thumbnailUrl,
      buttons, net, footer,
    }).catch(() => send([title && `*${title}*`, body].filter(Boolean).join('\n')));
  }
  // Preview link (externalAdReply, bukan gambar): judul/durasi/thumbnail
  // sebelum media dikirim. Gagal -> teks biasa di dalam ui.
  async function preview({ title, lines = [], body, thumbnailUrl, sourceUrl, mediaType }) {
    const text = lines.filter(Boolean).join('\n') || title || sourceUrl;
    await ui.sendLinkPreview(client, jid, {
      title: trunc(title, 120), body: trunc(body || '', 160) || undefined,
      thumbnailUrl, sourceUrl, text, mediaType, net,
    }).catch(() => send(text));
  }
  // Tombol pilihan TANPA thumbnail (sesudah preview+media): body tetap
  // memuat fallback teks manual seperti card().
  async function buttons({ title, lines = [], buttons: btns = [] }) {
    const fallback = btns.map((b, i) => `${i + 1}. ${b.text} — ketik ${b.id}`);
    const body = [...lines.filter(Boolean),
      ...(fallback.length ? ['', fallbackLabel, ...fallback] : [])].join('\n');
    await ui.sendButtons(client, jid, {
      text: [title && `*${trunc(title, 60)}*`, body].filter(Boolean).join('\n'),
      footer, buttons: btns,
    }).catch(() => send([title && `*${title}*`, body].filter(Boolean).join('\n')));
  }
  // List hasil + fallback teks lengkap di body (tombol bisa tak render).
  async function resultList({ heading, lines, rows, footer: listFooter }) {
    const body = [heading, '', ...lines].join('\n');
    await ui.sendList(client, jid, {
      text: body, footer: listFooter || 'Ketuk hasil untuk membuka',
      buttonTitle: 'Pilih hasil',
      sections: [{ title: trunc(heading.replace(/\*/g, ''), 24), rows: rows.slice(0, 10) }],
    }).catch(() => send(body));
  }
  // Jalankan dengan progress edit + error jujur. Mode download: error
  // non-user disembunyikan di balik pesan generik (+log); mode explore:
  // pesan error apa adanya (perilaku file flat lama masing-masing).
  async function job(label, work) {
    const progress = await ui.sendProgress(client, jid, `⏳ ${label}…`).catch(() => null);
    try {
      const done = await work(progress);
      await progress?.done(done || `✅ ${label} selesai.`);
    } catch (e) {
      let msg;
      if (jobMode === 'download') {
        if (!e.userError) console.error('[download]', label, e.detail || e.message);
        msg = `❌ ${e.userError ? e.message : 'Download gagal diambil dari server ini. Coba lagi beberapa menit lagi ya.'}`;
      } else {
        msg = `❌ ${e.message || 'Gagal.'}`;
      }
      if (progress) await progress.done(msg); else await send(msg);
    }
  }
  const infoLines = (d, size) => [
    d.title && trunc(d.title, 200),
    d.author && `👤 ${d.author}`,
    fmtClock(d.duration) && `⏱️ ${fmtClock(d.duration)}`,
    fmtBytesOrNull(size) && `📦 ${fmtBytesOrNull(size)}`,
  ];
  return { send, sendUrl, sendMediaList, sendAlbumUrls, card, preview, buttons, resultList, job, infoLines };
}

// Konteks plugin download: input URL dari teks/quote + token opsi.
export function downloadContext(ctx) {
  const sender = createSender(ctx, {
    footer: 'roccky-lite • download', fallbackLabel: 'Format lain:',
    defaultCardTitle: 'Download', jobMode: 'download',
  });
  const { command, text, prefix } = ctx;
  const quoted = ctx.event?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
  const quotedText = quoted?.conversation || quoted?.extendedTextMessage?.text
    || quoted?.imageMessage?.caption || quoted?.videoMessage?.caption || '';
  const input = extractUrl(text) || extractUrl(quotedText);
  const tokens = String(text || '').trim().split(/\s+/).filter(Boolean);
  const opts = tokens.filter((t) => !/^https?:\/\//i.test(t)).map((t) => t.toLowerCase());
  const usage = (example, extra = '') => sender.send(
    `👉🏻 *Contoh*: ${prefix}${command} ${example}${extra ? `\n${extra}` : ''}`);
  return { ...sender, input, tokens, opts, usage };
}

// Konteks plugin explore: arg bebas + pilihan nomor tersimpan per pengirim.
export function exploreContext(ctx) {
  const sender = createSender(ctx, {
    footer: 'roccky-lite • explore', fallbackLabel: 'Pilihan:',
    defaultCardTitle: 'Explore', jobMode: 'explore',
  });
  const { command, text, prefix, state } = ctx;
  const arg = String(text || '').trim();
  const tokens = arg.split(/\s+/).filter(Boolean);
  const TTL = 10 * 60_000;
  const savePick = (name, items) => state.set(`explore:${name}:${ctx.sender}`, { items, exp: Date.now() + TTL });
  const loadPick = (name) => {
    const saved = state.get(`explore:${name}:${ctx.sender}`);
    return saved?.exp > Date.now() ? saved.items : null;
  };
  const pickNumber = /^\d+$/.test(arg) ? Number(arg) : null;
  const usage = (example) => sender.send(`👉🏻 *Contoh*: ${prefix}${command} ${example}`);
  return { ...sender, arg, tokens, savePick, loadPick, pickNumber, usage };
}

// Handler download sosial yang sama persis (Instagram/X/Reddit).
export function runSocialDownload(ctx, h, { label, example, get }) {
  const { command, net, prefix } = ctx;
  if (!h.input) return h.usage(example);
  return h.job(`Mengambil ${label}`, async () => {
    const d = await get(net, h.input);
    const size = await h.sendMediaList(d.media, trunc(d.title || label, 300));
    await h.card({
      title: `📥 ${label}`,
      lines: [...h.infoLines(d, size), d.media.length > 1 && `🖼️ ${d.media.length} media`],
      thumbnailUrl: d.thumbnail,
      buttons: [{ text: '🔁 Download lagi', id: `${prefix}${command} ${h.input}` }],
    });
    return `✅ ${label} terkirim.`;
  });
}

// Handler download file yang sama persis (MediaFire/Google Drive).
export function runFileDownload(ctx, h, { label, example, get }) {
  if (!h.input) return h.usage(example);
  return h.job(`Mengambil ${label}`, async () => {
    const d = await get(ctx.net, h.input);
    if (d.size && d.size > ctx.config.mediaMaxBytes) {
      throw fail(`File ${fmtBytesOrNull(d.size)} melebihi batas bot ${fmtBytesOrNull(ctx.config.mediaMaxBytes)}. `
        + `Unduh langsung: ${d.downloadUrl}`);
    }
    const size = await h.sendUrl(d.downloadUrl, {
      type: 'document', fileName: d.name,
      caption: `📄 ${d.name}${fmtBytesOrNull(d.size) ? ` • ${fmtBytesOrNull(d.size)}` : ''}`,
    });
    return `✅ ${d.name} terkirim (${fmtBytesOrNull(size) || 'ukuran tidak diketahui'}).`;
  });
}

// List pin Pinterest bersama pinsearch/pinstalk/pinboard/pinmirip.
export function pinList(ctx, h, heading, pins) {
  const { prefix } = ctx;
  return h.resultList({
    heading,
    lines: pins.map((pin, i) => `${i + 1}. *${pin.title || 'Tanpa judul'}* (${pin.kind})`
      + `${pin.pinner?.username ? `\n   @${pin.pinner.username}${pin.saves ? ` • ${pin.saves.toLocaleString('id-ID')} saves` : ''}` : ''}`
      + `\n   ketik ${prefix}pin ${pin.id}`),
    rows: pins.map((pin) => ({
      title: trunc(pin.title || 'Tanpa judul', 24),
      description: [pin.kind, pin.pinner?.username && `@${pin.pinner.username}`,
        pin.saves && `${pin.saves} saves`].filter(Boolean).join(' • '),
      id: `${prefix}pin ${pin.id}`,
    })),
    footer: 'Ketuk pin untuk mengunduhnya',
  });
}

// Handler pencarian sticker pack yang sama persis (stickerpack/stickerly);
// detail hanya untuk stickerpack (slug -> daftar gambar), stickerly
// langsung memakai images dari hasil pencarian.
export function runStickerSearch(ctx, h, { label, search, detail }) {
  const { client, jid, command, net, ui, prefix } = ctx;
  async function sendStickers(urls, progress) {
    const items = urls.slice(0, 10);
    let sent = 0;
    for (const [i, url] of items.entries()) {
      await progress?.update(`⏳ ${label} ${i + 1}/${items.length}…`);
      const spool = await net.spool(url, { maxBytes: 2 * 1048576, timeoutMs: 30_000 });
      let outPath = spool.path; let converted = null;
      try {
        if (!/webp/i.test(spool.contentType || url)) {
          converted = net.tmpPath('.webp');
          await new Bun.Image(await Bun.file(spool.path).arrayBuffer())
            .resize(512, 512).webp().write(converted);
          outPath = converted;
        }
        await ui.sendMedia(client, jid, { type: 'sticker', media: outPath, mimetype: 'image/webp' });
        sent += 1;
      } finally {
        spool.cleanup();
        if (converted) rmSync(converted, { force: true });
      }
    }
    return sent;
  }
  if (h.pickNumber) {
    const item = h.loadPick(command)?.[h.pickNumber - 1];
    if (!item) return h.send(`❌ Pilihan tidak ada/kedaluwarsa. Cari lagi: ${prefix}${command} <kata>`);
    return h.job(`Mengambil ${label}`, async (p) => {
      const urls = detail ? (await detail(net, item.slug)).images : item.images;
      const sent = await sendStickers(urls, p);
      return `✅ ${sent} sticker terkirim${urls.length > sent ? ` (dari ${urls.length}, maks 10 per perintah)` : ''}.`;
    });
  }
  if (!h.arg) return h.usage('cat');
  return h.job(`Mencari ${label}`, async () => {
    const items = await search(net, h.arg);
    h.savePick(command, items);
    await h.resultList({
      heading: `📦 *${label}: ${h.arg}*`,
      lines: items.map((r, i) => `${i + 1}. ${r.title || r.name}${r.author ? ` — ${r.author}` : ''}\n   ketik ${prefix}${command} ${i + 1}`),
      rows: items.map((r, i) => ({
        title: trunc(r.title || r.name, 24), description: r.author || '',
        id: `${prefix}${command} ${i + 1}`,
      })),
      footer: 'Ketuk pack untuk mengirim stickernya',
    });
    return `✅ Hasil ${label} terkirim.`;
  });
}

// ---- Media URL langsung (plugins/media/*) ----
export const TYPE_BY_MIME = [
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
export const mimeOf = (url, contentType) => {
  const ct = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (ct && ct !== 'application/octet-stream' && ct !== 'binary/octet-stream') {
    // VN WhatsApp memakai ogg/opus; samakan labelnya agar render VN.
    return ct === 'audio/ogg' ? 'audio/ogg; codecs=opus' : ct;
  }
  return MIME_BY_EXT[extOf(url, '')] || '';
};
export const fileNameOf = (url, contentType) => {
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

export async function runTypedMedia(ctx) {
  const { client, jid, command, text, net, ui, prefix } = ctx;
  const send = (content, opts) => client.message.send(jid, content, opts);
  const [url, ...rest] = text.trim().split(/\s+/).filter(Boolean);
  const caption = rest.join(' ').trim() || undefined;
  const maxMb = Math.round(ctx.config.mediaMaxBytes / 1048576);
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
}
