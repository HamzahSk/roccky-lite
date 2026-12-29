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
//    Tap user masuk lagi sebagai pesan biasa: lib/core/dispatch.js extractText()
//    mengambil selectedButtonId / selectedRowId / paramsJson {id},
//    lalu dispatch command seperti user mengetiknya sendiri. Plugin
//    penerima TIDAK perlu handler khusus — cukup command biasa yang
//    membaca ctx.text. (parseButtonId() di bawah = cermin logika itu,
//    untuk hook/test yang memegang message mentah.)
// 2. FALLBACK TEKS selalu: tombol bisa tidak render (klien lama, grup
//    tertentu). Body pesan wajib tetap memuat pilihan sebagai teks
//    bernomor + command manualnya, mis. "1. MP3 — ketik .dlmp3 <url>".
//    Command tujuan juga harus tetap jalan diketik manual tanpa tombol.
//    Pengecualian kartu preview media (.play/.ytmp3): body = metadata,
//    fallback cukup satu baris ringkas tanpa link panjang (tombolnya
//    yang utama, link manual tidak diulang).
// 3. Batas: quick-reply maks 3 tombol (lebih = sendList, maks 10
//    section). display_text jaga ≤ ±20 karakter agar tidak terpotong.
// 4. id terlihat & bisa dipalsukan user: jangan taruh rahasia/token di
//    id, jangan jadikan id bukti otorisasi — validasi ulang argumen di
//    plugin tujuan (URL, kepemilikan, premium, limit) seperti input
//    ketikan biasa. State besar simpan di ctx.state/db, id cukup bawa
//    kunci pendeknya.
import { prepareAudioFile } from './audio.js';
import { resolveHeaderImage } from './thumbnail.js';

export { THUMBNAIL_MAX_BYTES } from './thumbnail.js';

const cleanButtons = (buttons) => (buttons || [])
  .filter((b) => b?.text && b?.id)
  .slice(0, 3)
  .map((b) => ({ text: String(b.text), id: String(b.id) }));

const nativeFlowButtons = (buttons) => cleanButtons(buttons).map((b) => ({
  name: 'quick_reply',
  buttonParamsJson: JSON.stringify({ display_text: b.text, id: b.id }),
}));

export function quickReplyMessage(text, footer, buttons, contextInfo) {
  return {
    interactiveMessage: {
      body: { text },
      footer: footer ? { text: footer } : undefined,
      // contextInfo ada di proto InteractiveMessage (zapo 1.14.0):
      // externalAdReply menempel di pesan tombol yang sama, bukan
      // pesan preview terpisah.
      contextInfo: contextInfo || {},
      nativeFlowMessage: {
        buttons: nativeFlowButtons(buttons),
        // Bentuk terbukti roccky_bot (Baileys fork buildNativeFlow):
        // messageParamsJson selalu ada walau kosong.
        messageParamsJson: '{}', messageVersion: 1,
      },
    },
  };
}

// Kirim tombol quick-reply (maks 3). Lihat pola di kepala file.
// opts.preview = { title, body, thumbnailUrl, sourceUrl, mediaType }
// -> externalAdReply di contextInfo pesan tombol ini (+ byte thumbnail
// bila net diberikan). Kirim ditolak -> ulang tanpa preview, tombol
// tetap sampai.
export async function sendButtons(client, jid, opts = {}) {
  const { text, footer, buttons, mentions, preview } = opts;
  const sendOpts = mentions?.length ? { mentions } : undefined;
  if (!preview) {
    return client.message.send(jid, quickReplyMessage(text, footer, buttons), sendOpts);
  }
  const thumbnail = await fetchThumbnailBytes(preview.thumbnailUrl, opts.net);
  try {
    const result = await client.message.send(jid,
      quickReplyMessage(text, footer, buttons,
        { externalAdReply: externalAdReplyInfo({ ...preview, thumbnail }) }), sendOpts);
    return { ...(result || {}), withPreview: true, withThumbnailBytes: Boolean(thumbnail?.length) };
  } catch {
    const result = await client.message.send(jid,
      quickReplyMessage(text, footer, buttons), sendOpts);
    return { ...(result || {}), withPreview: false, withThumbnailBytes: false };
  }
}

// Satu tombol single_select (list) dalam nativeFlow. Batas aman render:
// 10 section, 50 row/section, row tanpa title/id dibuang (row cacat
// membuat list tidak render).
const singleSelectButton = (buttonTitle, sections) => {
  const clean = (sections || []).slice(0, 10).map((sec) => ({
    title: sec.title,
    rows: (sec.rows || []).filter((r) => r?.title && r?.id).slice(0, 50)
      .map((r) => ({ title: r.title, description: r.description || '', id: r.id })),
  })).filter((sec) => sec.rows.length);
  if (!clean.length) return null;
  return {
    name: 'single_select',
    buttonParamsJson: JSON.stringify({ title: buttonTitle || 'Pilih', sections: clean }),
  };
};

export function listMessage(text, footer, buttonTitle, sections, buttons) {
  return {
    interactiveMessage: {
      body: { text },
      footer: footer ? { text: footer } : undefined,
      contextInfo: {},
      nativeFlowMessage: {
        buttons: [...nativeFlowButtons(buttons),
          singleSelectButton(buttonTitle, sections)].filter(Boolean),
        messageParamsJson: '{}', messageVersion: 1,
      },
    },
  };
}

// Kirim list pilihan (single_select) untuk pilihan > 3.
export async function sendList(client, jid, { text, footer, buttonTitle = 'Pilih', sections, buttons, mentions } = {}) {
  return client.message.send(jid, listMessage(text, footer, buttonTitle, sections, buttons),
    mentions?.length ? { mentions } : undefined);
}

// Card = interactiveMessage dengan header (judul dan/atau gambar) +
// body + tombol. headerImage = descriptor hasil client.message.upload()
// ({url, directPath, mediaKey, fileSha256, fileEncSha256, fileLength,
// mediaKeyTimestamp, mimetype}) — proto Header.imageMessage memang
// menuntut media yang sudah ter-upload, bukan URL mentah.
// Card satu pesan: header thumbnail + body + quick-reply buttons DAN
// list (single_select) dalam nativeFlow yang sama — menu tidak lagi
// terpisah dua pesan. list = { buttonTitle, sections }.
export function cardMessage({ title, body, footer, buttons, list, headerImage, preview, thumbnail } = {}) {
  // Header selalu ada + hasMediaAttachment eksplisit, persis
  // prepareHeader roccky_bot; descriptor tidak lengkap tidak
  // ditempel (header gambar cacat = pesan unsupported di klien).
  const image = headerImage?.url && headerImage?.directPath && headerImage?.mediaKey
    ? headerImage : null;
  const header = {
    title: title || '',
    hasMediaAttachment: Boolean(image),
    ...(image ? { imageMessage: image } : {}),
  };
  return {
    interactiveMessage: {
      header,
      body: { text: body || title || ' ' },
      footer: footer ? { text: footer } : undefined,
      contextInfo: preview
        ? { externalAdReply: externalAdReplyInfo({ ...preview, thumbnail }) }
        : {},
      nativeFlowMessage: {
        buttons: [...nativeFlowButtons(buttons),
          list && singleSelectButton(list.buttonTitle, list.sections)].filter(Boolean),
        messageParamsJson: '{}', messageVersion: 1,
      },
    },
  };
}

// sendCard(client, jid, { title, body, footer, buttons, list, home,
//   thumbnailUrl | thumbnailPath, thumbnailFallbackPath,
//   thumbnailMimetype, preview, net, mentions })
// - Thumbnail: URL/path utama (>512 KB di-resize) -> fallback lokal ->
//   header teks; cache descriptor TTL. Detail: lib/media/thumbnail.js.
// - opts.preview { title, body, thumbnailUrl, sourceUrl, mediaType }:
//   externalAdReply menempel di contextInfo pesan card ini (preview
//   link, bukan header gambar) — header image tidak di-upload.
// - Thumbnail gagal -> card teks+tombol. Tanpa tombol -> gambar+caption
//   (atau teks polos bila thumbnail juga gagal).
// - Return hasil send zapo + withThumbnail:boolean (+ withPreview).
export async function sendCard(client, jid, opts = {}) {
  const { title, body, footer, buttons, list, mentions, preview } = opts;
  const clean = cleanButtons(buttons);
  const hasList = Boolean(list?.sections?.some((sec) => sec.rows?.length));
  const headerImage = preview ? null : await resolveHeaderImage(client, opts);
  const thumbnail = preview
    ? await fetchThumbnailBytes(preview.thumbnailUrl, opts.net) : null;
  const sendOpts = mentions?.length ? { mentions } : undefined;
  let result;
  if (clean.length || hasList) {
    const msg = cardMessage({
      title, body, footer, buttons: clean, list, headerImage, preview, thumbnail,
    });
    try {
      result = await client.message.send(jid, msg, sendOpts);
    } catch {
      // Kartu penuh ditolak: turun bertahap — kartu tombol/list
      // tanpa header gambar/preview, lalu teks polos. User tidak
      // boleh menerima pesan unsupported/error untuk detail biasa.
      try {
        result = await client.message.send(jid,
          cardMessage({ title, body, footer, buttons: clean, list }), sendOpts);
        return { ...(result || {}), withThumbnail: false, withPreview: false, fallback: 'card-text' };
      } catch {
        result = await client.message.send(jid,
          [title && `*${title}*`, body, footer].filter(Boolean).join('\n') || ' ', sendOpts);
        return { ...(result || {}), withThumbnail: false, withPreview: false, fallback: 'text' };
      }
    }
  } else if (headerImage) {
    const caption = [title && `*${title}*`, body, footer].filter(Boolean).join('\n');
    result = await client.message.send(jid,
      { imageMessage: { ...headerImage, caption: caption || undefined } }, sendOpts);
  } else {
    result = await client.message.send(jid,
      [title && `*${title}*`, body, footer].filter(Boolean).join('\n') || ' ', sendOpts);
  }
  return {
    ...(result || {}),
    withThumbnail: Boolean(headerImage),
    withPreview: Boolean(preview && (clean.length || hasList)),
    withThumbnailBytes: Boolean(thumbnail?.length),
  };
}

// === PREVIEW LINK ===
// Dua jalur, jangan dicampur:
// 1. sendLinkPreview = preview tautan ASLI WhatsApp lewat typed text
//    zapo { type:'text', linkPreview:{ matchedText, title, description,
//    thumbnail } } — zapo merakit extendedTextMessage matchedText/title/
//    description/jpegThumbnail inline (<=64 KB) + upload thumbnail HQ
//    (thumbnailDirectPath/mediaKey/dll). Override objek tetap jalan
//    walau client linkPreview.enabled=false (itu hanya mematikan
//    auto-fetch). Syarat render klien: teks WAJIB memuat URL yang sama
//    dengan matchedText.
// 2. opts.preview di sendButtons/sendCard = externalAdReply di
//    contextInfo pesan tombol/card. TERBUKTI TIDAK render di HP user
//    (v0.7.2, nativeFlow) dan standalone extendedText externalAdReply
//    tanpa matchedText/URL di teks juga tidak tampil (v0.7.1) — jangan
//    pakai jalur ini untuk preview yang harus terlihat; ia hanya
//    dipertahankan sebagai opsi card lama.
// Diagnosis v0.7.1/v0.7.2 vs pola terbukti: roccky_bot (Baileys fork)
// mengirim externalAdReply top-level { title, body, thumbnail: Buffer
// kecil, url, sourceUrl, largeThumbnail } dan fork mengonversinya ke
// contextInfo.externalAdReply (sourceUrl diambil dari field `url`,
// renderLargerThumbnail dari `largeThumbnail`); richLink fork memakai
// matchedText+title+description+jpegThumbnail+HQ upload — persis yang
// zapo typed linkPreview hasilkan. Lite lama menyimpang di: teks tanpa
// URL/matchedText, thumbnail byte mentah s.d. 512 KB tanpa resize
// (inline WA/zapo cap 64 KB), dan menempel di nativeFlow.
export function externalAdReplyInfo({ title, body, thumbnailUrl, sourceUrl, mediaType, thumbnail } = {}) {
  const info = {
    title: title || undefined,
    body: body || undefined,
    mediaType: mediaType === 2 ? 2 : 1,
    thumbnailUrl: thumbnailUrl || undefined,
    sourceUrl: sourceUrl || undefined,
    mediaUrl: sourceUrl || undefined,
    renderLargerThumbnail: true,
    showAdAttribution: false,
  };
  if (thumbnail?.length) info.thumbnail = thumbnail;
  return info;
}

// Byte thumbnail kecil untuk externalAdReply; null bila gagal/bukan
// gambar — preview tetap terkirim via thumbnailUrl.
export async function fetchThumbnailBytes(thumbnailUrl, net) {
  const thumb = await fetchPreviewThumbnail(thumbnailUrl, net);
  return thumb?.bytes || null;
}

// Thumbnail preview link: unduh (cap 512 KB) lalu resize JPEG maks
// lebar 480 q72 (hqdefault YouTube memang 480x360) supaya byte inline
// jpegThumbnail zapo (cap 64 KB) selalu terisi dan upload HQ ringan;
// masih >64 KB -> pass kedua lebar 320 q65. Return { bytes, width,
// height } atau null (gagal/bukan gambar -> preview teks saja).
export async function fetchPreviewThumbnail(thumbnailUrl, net, maxBytes = 512 * 1024) {
  if (!thumbnailUrl || !net?.spool || typeof Bun === 'undefined') return null;
  let spool = null;
  try {
    spool = await net.spool(thumbnailUrl, { maxBytes, timeoutMs: 15_000 });
    if (!/^image\//.test(spool.contentType || '')) return null;
    const raw = await Bun.file(spool.path).arrayBuffer();
    const meta = await new Bun.Image(raw).metadata();
    if (!meta.width || !meta.height) return null;
    const encode = async (maxWidth, quality) => {
      const scale = Math.min(1, maxWidth / meta.width);
      const width = Math.max(1, Math.round(meta.width * scale));
      const height = Math.max(1, Math.round(meta.height * scale));
      const bytes = new Uint8Array(await new Bun.Image(raw)
        .resize(width, height).jpeg({ quality }).bytes());
      return { bytes, width, height };
    };
    let thumb = await encode(480, 72);
    if (thumb.bytes.length > 64 * 1024) thumb = await encode(320, 65);
    return thumb.bytes.length ? thumb : null;
  } catch { return null; } finally { spool?.cleanup(); }
}

// Konten typed text zapo untuk preview link. Teks dipaksa memuat
// sourceUrl (matchedText harus persis substring teks, syarat render).
export function linkPreviewContent(opts = {}) {
  const url = opts.sourceUrl || opts.url || '';
  let text = opts.text || [opts.title && `*${opts.title}*`, opts.body]
    .filter(Boolean).join('\n') || url || ' ';
  if (url && !text.includes(url)) text = `${text}\n${url}`;
  return {
    type: 'text',
    text,
    linkPreview: {
      matchedText: url || undefined,
      title: opts.title || undefined,
      description: opts.body || opts.description || undefined,
      previewType: 0,
      thumbnail: opts.thumbnail?.bytes ? opts.thumbnail : undefined,
    },
  };
}

// sendLinkPreview(client, jid, { title, body, thumbnailUrl, sourceUrl,
//   text, net, mentions }) — alias sendPreview. Pesan teks metadata +
// thumbnail preview link, TANPA tombol. Return hasil send +
// withPreview/withThumbnailBytes; fallback teks biasa
// (withPreview:false) bila kirim preview ditolak.
export async function sendLinkPreview(client, jid, opts = {}) {
  const sendOpts = opts.mentions?.length ? { mentions: opts.mentions } : undefined;
  const thumbnail = await fetchPreviewThumbnail(opts.thumbnailUrl, opts.net, opts.thumbnailMaxBytes);
  const content = linkPreviewContent({ ...opts, thumbnail });
  try {
    const result = await client.message.send(jid, content, sendOpts);
    return { ...(result || {}), withPreview: true, withThumbnailBytes: Boolean(thumbnail?.bytes?.length) };
  } catch {
    const result = await client.message.send(jid, content.text, sendOpts);
    return { ...(result || {}), withPreview: false, withThumbnailBytes: false };
  }
}
export const sendPreview = sendLinkPreview;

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
  if (type === 'sticker' && typeof opts.isAnimated === 'boolean') msg.isAnimated = opts.isAnimated;
  // Sticker audio (pola BOTCAHX/RTXZY-MD plugins/sticker-sa.js):
  // AudioMessage ter-encode ditempel sebagai unknown field 26 di
  // stickerMessage; zapo spread meneruskan $unknowns ke proto.
  if (type === 'sticker' && opts.stickerAudioUnknown) msg.$unknowns = [opts.stickerAudioUnknown];
  if (opts.contextInfo) msg.contextInfo = opts.contextInfo;
  return msg;
}

// sendMedia(client, jid, { ...mediaMessage opts, mentions, quote })
// Audio dari path file selalu lewat prepareAudioFile (lib/media/audio.js):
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

// Encode AudioMessage (descriptor hasil client.message.upload type
// 'ptt') sebagai unknown field 26 stickerMessage — pola sticker audio
// BOTCAHX/RTXZY-MD (plugins/sticker-sa.js deliverStickerAudio), ditulis
// manual agar tidak import proto zapo ke plugin. Field AudioMessage
// terverifikasi dari proto zapo 1.14.0: url1 mimetype2 fileSha256(3)
// fileLength4 seconds5 ptt6 mediaKey7 fileEncSha256(8) directPath9
// mediaKeyTimestamp10 streamingSidecar18 waveform19.
const varintBytes = (value) => {
  const bytes = [];
  let rest = Math.max(0, Math.trunc(Number(value) || 0));
  do {
    const chunk = rest & 0x7f;
    rest = Math.floor(rest / 128);
    bytes.push(rest ? chunk | 0x80 : chunk);
  } while (rest);
  return bytes;
};
const lengthDelimited = (field, payload) => Uint8Array.from([
  ...varintBytes((field << 3) | 2), ...varintBytes(payload.length), ...payload,
]);
const varintField = (field, value) => Uint8Array.from([
  ...varintBytes((field << 3) | 0), ...varintBytes(value),
]);
export function encodeStickerAudioUnknown(descriptor, { seconds = 0 } = {}) {
  if (!descriptor?.url || !descriptor?.directPath || !descriptor?.mediaKey) {
    throw new Error('descriptor upload audio tidak lengkap');
  }
  const text = (value) => new TextEncoder().encode(String(value));
  const parts = [
    lengthDelimited(1, text(descriptor.url)),
    lengthDelimited(2, text(descriptor.mimetype || 'audio/ogg; codecs=opus')),
  ];
  if (descriptor.fileSha256) parts.push(lengthDelimited(3, descriptor.fileSha256));
  if (descriptor.fileLength) parts.push(varintField(4, descriptor.fileLength));
  if (seconds > 0) parts.push(varintField(5, Math.round(seconds)));
  parts.push(varintField(6, 1)); // ptt
  parts.push(lengthDelimited(7, descriptor.mediaKey));
  if (descriptor.fileEncSha256) parts.push(lengthDelimited(8, descriptor.fileEncSha256));
  parts.push(lengthDelimited(9, text(descriptor.directPath)));
  if (descriptor.mediaKeyTimestamp) parts.push(varintField(10, descriptor.mediaKeyTimestamp));
  if (descriptor.streamingSidecar) parts.push(lengthDelimited(18, descriptor.streamingSidecar));
  const audioMessage = Buffer.concat(parts.map((part) => Buffer.from(part)));
  return lengthDelimited(26, audioMessage);
}
