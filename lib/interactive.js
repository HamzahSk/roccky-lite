// Fondasi interaktif + media untuk semua plugin (ctx.ui). Raw proto
// interactiveMessage (nativeFlow) — zapo-js tidak punya typed builder
// button/list/card, jadi payload dirakit sendiri meniru bentuk yang
// terbukti render di elaina-baileys; zapo mengurus stanza + node <biz>.
// Media memakai typed builder zapo (terverifikasi types/proto 1.14.0).
//
// === POLA TOMBOL PILIHAN (wajib konsisten di semua batch fitur) ===
// 1. id tombol/row = PAYLOAD COMMAND lengkap, bukan kode opaque:
//      buttons: [{ text: '⬇️ MP3', id: `${prefix}dlmp3 ${url}` }]
//      rows:    [{ title: 'Hasil 1', description: '…', id: `${prefix}play 3` }]
//    Tap user masuk lagi sebagai pesan biasa: index.js extractText()
//    mengambil selectedButtonId / selectedRowId / paramsJson {id},
//    lalu dispatch command seperti user mengetiknya sendiri. Plugin
//    penerima TIDAK perlu handler khusus — cukup command biasa yang
//    membaca ctx.text. (parseButtonId() di bawah = cermin logika itu,
//    untuk hook/test yang memegang message mentah.)
// 2. FALLBACK TEKS selalu: tombol bisa tidak render (klien lama, grup
//    tertentu). Body pesan wajib tetap memuat pilihan sebagai teks
//    bernomor + command manualnya, mis. "1. MP3 — ketik .dlmp3 <url>".
//    Command tujuan juga harus tetap jalan diketik manual tanpa tombol.
// 3. Batas: quick-reply maks 3 tombol (lebih = sendList, maks 10
//    section). display_text jaga ≤ ±20 karakter agar tidak terpotong.
// 4. id terlihat & bisa dipalsukan user: jangan taruh rahasia/token di
//    id, jangan jadikan id bukti otorisasi — validasi ulang argumen di
//    plugin tujuan (URL, kepemilikan, premium, limit) seperti input
//    ketikan biasa. State besar simpan di ctx.state/db, id cukup bawa
//    kunci pendeknya.
import { statSync } from 'node:fs';
import { prepareAudioFile } from './audio.js';

// Cap thumbnail card: header gambar tidak boleh membebani RAM/bandwidth
// panel 562 MB. Lebih dari ini = card tanpa gambar (bukan gagal).
export const THUMBNAIL_MAX_BYTES = 512 * 1024;

const cleanButtons = (buttons) => (buttons || [])
  .filter((b) => b?.text && b?.id)
  .slice(0, 3)
  .map((b) => ({ text: String(b.text), id: String(b.id) }));

const nativeFlowButtons = (buttons) => cleanButtons(buttons).map((b) => ({
  name: 'quick_reply',
  buttonParamsJson: JSON.stringify({ display_text: b.text, id: b.id }),
}));

export function quickReplyMessage(text, footer, buttons) {
  return {
    interactiveMessage: {
      body: { text },
      footer: footer ? { text: footer } : undefined,
      nativeFlowMessage: { buttons: nativeFlowButtons(buttons), messageVersion: 1 },
    },
  };
}

// Kirim tombol quick-reply (maks 3). Lihat pola di kepala file.
export async function sendButtons(client, jid, { text, footer, buttons, mentions } = {}) {
  return client.message.send(jid, quickReplyMessage(text, footer, buttons),
    mentions?.length ? { mentions } : undefined);
}

export function listMessage(text, footer, buttonTitle, sections) {
  return {
    interactiveMessage: {
      body: { text },
      footer: footer ? { text: footer } : undefined,
      nativeFlowMessage: {
        buttons: [{
          name: 'single_select',
          buttonParamsJson: JSON.stringify({
            title: buttonTitle,
            // Batas aman render: 10 section, 50 row/section, row tanpa
            // title/id dibuang (row cacat membuat list tidak render).
            sections: (sections || []).slice(0, 10).map((s) => ({
              title: s.title,
              rows: (s.rows || []).filter((r) => r?.title && r?.id).slice(0, 50)
                .map((r) => ({ title: r.title, description: r.description || '', id: r.id })),
            })).filter((s) => s.rows.length),
          }),
        }],
        messageVersion: 1,
      },
    },
  };
}

// Kirim list pilihan (single_select) untuk pilihan > 3.
export async function sendList(client, jid, { text, footer, buttonTitle = 'Pilih', sections, mentions } = {}) {
  return client.message.send(jid, listMessage(text, footer, buttonTitle, sections),
    mentions?.length ? { mentions } : undefined);
}

// Card = interactiveMessage dengan header (judul dan/atau gambar) +
// body + tombol. headerImage = descriptor hasil client.message.upload()
// ({url, directPath, mediaKey, fileSha256, fileEncSha256, fileLength,
// mediaKeyTimestamp, mimetype}) — proto Header.imageMessage memang
// menuntut media yang sudah ter-upload, bukan URL mentah.
export function cardMessage({ title, body, footer, buttons, headerImage } = {}) {
  const header = {};
  if (title && body) header.title = title;
  if (headerImage) {
    header.hasMediaAttachment = true;
    header.imageMessage = headerImage;
  }
  return {
    interactiveMessage: {
      header: Object.keys(header).length ? header : undefined,
      body: { text: body || title || ' ' },
      footer: footer ? { text: footer } : undefined,
      nativeFlowMessage: { buttons: nativeFlowButtons(buttons), messageVersion: 1 },
    },
  };
}

// Upload thumbnail card; SEMUA kegagalan (spool, cap, bukan gambar,
// upload, client tanpa upload) menghasilkan null — thumbnail tidak
// pernah boleh menggagalkan fitur, card tetap terkirim tanpa gambar.
async function resolveHeaderImage(client, { thumbnailUrl, thumbnailPath, thumbnailMimetype, net }) {
  if (typeof client?.message?.upload !== 'function') return null;
  let spool = null;
  try {
    let path = thumbnailPath;
    let mimetype = thumbnailMimetype;
    if (!path && thumbnailUrl) {
      if (!net?.spool) return null; // tanpa ctx.net tidak fetch URL liar
      spool = await net.spool(thumbnailUrl, { maxBytes: THUMBNAIL_MAX_BYTES });
      path = spool.path;
      mimetype = mimetype || spool.contentType;
    }
    if (!path) return null;
    if (statSync(path).size > THUMBNAIL_MAX_BYTES) return null;
    mimetype = String(mimetype || 'image/jpeg').split(';')[0].trim().toLowerCase();
    if (!mimetype.startsWith('image/')) return null;
    const up = await client.message.upload(path, { type: 'image', mimetype });
    if (!up?.url || !up?.directPath || !up?.mediaKey) return null;
    return {
      url: up.url, directPath: up.directPath, mediaKey: up.mediaKey,
      fileSha256: up.fileSha256, fileEncSha256: up.fileEncSha256,
      fileLength: up.fileLength, mediaKeyTimestamp: up.mediaKeyTimestamp,
      mimetype: up.mimetype || mimetype,
    };
  } catch {
    return null;
  } finally {
    spool?.cleanup();
  }
}

// sendCard(client, jid, { title, body, footer, buttons,
//   thumbnailUrl | thumbnailPath, thumbnailMimetype, net, mentions })
// - thumbnailUrl di-spool via net (cap 512 KB); thumbnailPath file lokal
//   (cap sama — resize dulu pakai Bun.Image bila lebih besar).
// - Thumbnail gagal -> card teks+tombol. Tanpa tombol -> gambar+caption
//   (atau teks polos bila thumbnail juga gagal).
// - Return hasil send zapo + withThumbnail:boolean.
export async function sendCard(client, jid, opts = {}) {
  const { title, body, footer, buttons, mentions } = opts;
  const clean = cleanButtons(buttons);
  const headerImage = await resolveHeaderImage(client, opts);
  const sendOpts = mentions?.length ? { mentions } : undefined;
  let result;
  if (clean.length) {
    result = await client.message.send(jid,
      cardMessage({ title, body, footer, buttons: clean, headerImage }), sendOpts);
  } else if (headerImage) {
    const caption = [title && `*${title}*`, body, footer].filter(Boolean).join('\n');
    result = await client.message.send(jid,
      { imageMessage: { ...headerImage, caption: caption || undefined } }, sendOpts);
  } else {
    result = await client.message.send(jid,
      [title && `*${title}*`, body, footer].filter(Boolean).join('\n') || ' ', sendOpts);
  }
  return { ...(result || {}), withThumbnail: Boolean(headerImage) };
}

// === MEDIA ===
// Field terverifikasi dari zapo types + proto (spec/proto) + builder
// dist/client/messaging/messages.js: builder meneruskan semua field
// ekstra ke proto media (spread), dan memilih konteks enkripsi/upload
// dari flag: audio+ptt -> 'ptt' (/mms/ptt), video+gifPlayback -> 'gif'
// (/mms/gif), type 'ptv' -> ptvMessage (/mms/video). Caption hanya ada
// di image/video/document; audio/ptv/sticker tidak punya caption —
// caption untuk mereka dibuang di sini, kirim teks terpisah bila perlu.
const DEFAULT_MIME = {
  image: 'image/jpeg', video: 'video/mp4', ptv: 'video/mp4',
  audio: 'audio/mpeg', document: 'application/octet-stream', sticker: 'image/webp',
};

// mediaMessage({ type, media, mimetype, caption, fileName, ptt,
//   gifPlayback, seconds, width, height, waveform, contextInfo })
// type: image|video|ptv|audio|document|sticker, alias vn (=audio+ptt)
// dan gif (=video+gifPlayback). media: path spool (disarankan) /
// Uint8Array / stream — diteruskan apa adanya ke zapo.
export function mediaMessage(opts = {}) {
  let { type, ptt, gifPlayback } = opts;
  type = String(type || '').toLowerCase();
  if (['vn', 'voice', 'voice-note', 'ptt'].includes(type)) { type = 'audio'; ptt = true; }
  if (type === 'gif') { type = 'video'; gifPlayback = true; }
  if (!DEFAULT_MIME[type]) throw new Error(`tipe media tidak dikenal: ${opts.type}`);
  if (!opts.media) throw new Error('media wajib diisi (path spool / Uint8Array)');
  const msg = {
    type,
    media: opts.media,
    mimetype: opts.mimetype
      || (type === 'audio' && ptt ? 'audio/ogg; codecs=opus' : DEFAULT_MIME[type]),
  };
  if (type === 'audio' && ptt) msg.ptt = true;
  if (type === 'video' && gifPlayback) msg.gifPlayback = true;
  if (opts.caption && ['image', 'video', 'document'].includes(type)) msg.caption = opts.caption;
  if (type === 'document' && opts.fileName) msg.fileName = opts.fileName;
  if (opts.seconds > 0 && ['video', 'ptv', 'audio'].includes(type)) msg.seconds = Math.round(opts.seconds);
  if (opts.width > 0 && ['image', 'video', 'ptv', 'sticker'].includes(type)) msg.width = Math.round(opts.width);
  if (opts.height > 0 && ['image', 'video', 'ptv', 'sticker'].includes(type)) msg.height = Math.round(opts.height);
  if (type === 'audio' && opts.waveform) msg.waveform = opts.waveform;
  if (opts.contextInfo) msg.contextInfo = opts.contextInfo;
  return msg;
}

// sendMedia(client, jid, { ...mediaMessage opts, mentions, quote })
// Audio dari path file selalu lewat prepareAudioFile (lib/audio.js):
// sniff magic bytes -> mimetype akurat (content-type provider sering
// bohong, mis. audio FB berlabel video/mp4), VN non-Opus dikonversi ke
// OGG/Opus (WA tidak memutar MP3 sebagai voice note), seconds/waveform
// diisi. Gagal konversi -> audio biasa/dokumen + catatan jujur, tidak
// pernah VN rusak. Ini menutup SEMUA jalur: .vn/.audio/.dl, downloader
// (ttvn/fbvn/ytmp3/spotify/play), suno, tovn, sendApiMedia.
export async function sendMedia(client, jid, opts = {}) {
  const sendOpts = {};
  if (opts.mentions?.length) sendOpts.mentions = opts.mentions;
  if (opts.quote) sendOpts.quote = opts.quote;
  const type = String(opts.type || '').toLowerCase();
  const isAudio = ['audio', 'vn', 'voice', 'voice-note', 'ptt'].includes(type);
  if (isAudio && typeof opts.media === 'string') {
    const wantPtt = Boolean(opts.ptt) || type !== 'audio';
    const prepared = await prepareAudioFile(opts.media, {
      ptt: wantPtt, seconds: opts.seconds, home: opts.home,
      convertImpl: opts.convertImpl,
    });
    const result = await client.message.send(jid, mediaMessage({
      ...opts,
      type: prepared.asDocument ? 'document' : 'audio',
      media: prepared.path,
      mimetype: prepared.mimetype,
      ptt: prepared.ptt,
      seconds: prepared.seconds,
      waveform: prepared.waveform,
      fileName: prepared.asDocument ? (opts.fileName || 'audio') : opts.fileName,
    }), Object.keys(sendOpts).length ? sendOpts : undefined);
    if (prepared.fallback) {
      await client.message.send(jid, wantPtt
        ? 'ℹ️ Voice note gagal dikonversi ke format WhatsApp, dikirim sebagai audio biasa ya.'
        : 'ℹ️ Format audio ini tidak didukung WhatsApp dan gagal dikonversi, dikirim sebagai file ya.')
        .catch(() => {});
    }
    return { ...(result || {}), audioPrepared: prepared };
  }
  return client.message.send(jid, mediaMessage(opts),
    Object.keys(sendOpts).length ? sendOpts : undefined);
}

// Album: zapo tidak punya API album. Kirim media berurutan; klien penerima
// mengelompokkannya jadi album. Caption hanya di item pertama.
export async function sendAlbum(client, jid, items) {
  const sent = [];
  for (const [i, item] of items.slice(0, 30).entries()) {
    sent.push(await client.message.send(jid, mediaMessage({
      type: item.type || 'image',
      media: item.media, // path file lebih hemat RAM daripada Buffer
      mimetype: item.mimetype,
      gifPlayback: item.gifPlayback,
      caption: i === 0 ? item.caption : undefined,
    })));
  }
  return sent;
}

// Poll + reaction: typed builder zapo (terverifikasi di types 1.14.0).
export function pollMessage(name, options, selectableCount = 1) {
  return { type: 'poll', name, options: options.slice(0, 12), selectableCount };
}

export async function react(client, event, emoji) {
  return client.message.send(event.key.remoteJid, { type: 'reaction', emoji, target: event.key });
}

// Ambil id pilihan dari message jawaban tombol/list mentah (cermin
// extractText index.js). Return string id (payload command) atau null.
export function parseButtonId(message) {
  if (!message) return null;
  const direct = message.buttonsResponseMessage?.selectedButtonId
    || message.listResponseMessage?.singleSelectReply?.selectedRowId
    || message.templateButtonReplyMessage?.selectedId;
  if (direct) return String(direct);
  const params = message.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson;
  if (params) {
    try { const id = JSON.parse(params).id; return id ? String(id) : null; }
    catch { return null; }
  }
  return null;
}

// Edit progress: satu pesan diedit berkala (typed builder zapo, opsi
// editKey terverifikasi). update() ter-serial + dedupe teks sama, dan
// kegagalan edit ditelan — progress tidak boleh menggagalkan fitur.
// done(text) = update terakhir (sama, alias semantik untuk pemanggil).
export async function sendProgress(client, jid, text) {
  const { id } = await client.message.send(jid, text);
  let last = text;
  let chain = Promise.resolve();
  const update = (next) => {
    if (!next || next === last) return chain;
    last = next;
    chain = chain.then(() => client.message.send(jid, next,
      { editKey: { remoteJid: jid, id, fromMe: true } })).catch(() => {});
    return chain;
  };
  return { id, update, done: update };
}
