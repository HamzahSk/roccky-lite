// Helper bersama plugin ai/* (pecahan plugins/ai.js tahap B4): potong
// teks, progress, dan media masuk (quoted menang atas caption langsung;
// semantik persis ai.js lama, beda dari ctx.downloadMedia host yang
// mengembalikan spool path — di sini buffer + download event langsung).
import { readFileSync, rmSync } from 'node:fs';

export const clean = (v) => (typeof v === 'string' ? v.trim() : '');

// Potong teks panjang di batas paragraf/baris/kata; tidak pernah diam-diam.
export function splitText(text, limit = 3500) {
  const max = limit - 24;
  const chunks = [];
  let rest = String(text || '').trim();
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max);
    if (cut < max * 0.5) cut = rest.lastIndexOf('\n', max);
    if (cut < max * 0.5) cut = rest.lastIndexOf(' ', max);
    if (cut <= 0) cut = max;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.length <= 1 ? chunks
    : chunks.map((c, i) => `📄 *Bagian ${i + 1}/${chunks.length}*\n\n${c}`);
}

// Progress tidak boleh menggagalkan fitur bila edit/kirim gagal.
export async function startProgress(ctx, text) {
  try { return await ctx.ui.sendProgress(ctx.client, ctx.jid, text); }
  catch { return { update: async () => {}, done: async () => {} }; }
}

// --- media/teks dari pesan yang di-quote atau caption langsung ---
const MEDIA_KEYS = ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage'];
function findMedia(message) {
  if (!message) return null;
  for (const key of MEDIA_KEYS) {
    if (message[key]) return { key, node: message[key] };
  }
  return null;
}
function quotedOf(ctx) {
  return ctx.event?.message?.extendedTextMessage?.contextInfo?.quotedMessage || null;
}
export function quotedText(ctx) {
  const q = quotedOf(ctx);
  if (!q) return '';
  return clean(q.conversation || q.extendedTextMessage?.text
    || q.imageMessage?.caption || q.videoMessage?.caption
    || q.documentMessage?.caption);
}
// Media yang di-quote menang; bila tidak ada, media caption langsung.
export function inputMedia(ctx) {
  const quoted = findMedia(quotedOf(ctx));
  if (quoted) return { ...quoted, direct: false };
  const direct = findMedia(ctx.event?.message);
  return direct ? { ...direct, direct: true } : null;
}
const EXT_BY_MIME = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.ms-powerpoint': 'ppt', 'text/plain': 'txt',
  'application/epub+zip': 'epub', 'image/jpeg': 'jpg', 'image/png': 'png',
  'image/webp': 'webp', 'image/heic': 'heic', 'image/gif': 'gif',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a',
  'audio/aac': 'aac', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
  'audio/flac': 'flac', 'audio/ogg': 'ogg', 'video/mp4': 'mp4',
  'video/quicktime': 'mov', 'video/x-msvideo': 'avi',
  'video/webm': 'webm', 'video/x-matroska': 'mkv',
};
export function mediaExt(media) {
  const named = clean(media.node.fileName).split('.').pop()?.toLowerCase();
  if (named && Object.values(EXT_BY_MIME).includes(named)) return named;
  const mime = clean(media.node.mimetype).split(';')[0].toLowerCase();
  return EXT_BY_MIME[mime] || null;
}
export async function downloadMediaBuffer(ctx, media, maxBytes) {
  const path = ctx.net.tmpPath('.bin');
  try {
    await ctx.client.message.downloadToFile(
      media.direct ? ctx.event : { [media.key]: media.node }, path, { maxBytes });
    return readFileSync(path);
  } finally { rmSync(path, { force: true }); }
}

