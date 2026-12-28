// Penyesuaian foto ke rasio template render (.jjam/.amrender; nanti
// .capcut) — adaptasi roccky_bot lib/photo-fit.js (sharp) ke lite:
// Bun.Image tidak punya crop/composite/blur, jadi mode crop/fit/blur
// dikerjakan ffmpeg statis lite lewat antrean konversi global
// (lib/media/ffmpeg.js, 1 job, -threads 1). Metadata dimensi dari
// Bun.Image (tanpa decode penuh).
//
// Mode: normal (apa adanya, default) | crop (penuhi frame, potong
// tengah) | fit (utuh + bar hitam) | blur (utuh di tengah, latar
// foto sama diperbesar + blur + digelapkan). Hasil JPEG, sisi
// terpanjang maks 1920, tidak upscale melewati foto asli.
import { convertMedia } from './ffmpeg.js';

export const PHOTO_FIT_MODES = ['normal', 'crop', 'fit', 'blur'];
export const PHOTO_FIT_LABELS = {
  normal: 'normal (apa adanya)',
  crop: 'crop (penuhi frame, potong tengah)',
  fit: 'fit (utuh + bar hitam)',
  blur: 'blur (utuh + latar blur)',
};
const MODE_ALIASES = {
  normal: 'normal', asli: 'normal', original: 'normal', default: 'normal',
  crop: 'crop', cover: 'crop', potong: 'crop',
  fit: 'fit', contain: 'fit',
  blur: 'blur',
};
export const normalizePhotoFitMode = (value) => MODE_ALIASES[
  String(value || '').trim().toLowerCase()] || null;

const MAX_DIMENSION = 1920;
const MIN_RATIO = 0.05;
const MAX_RATIO = 20;

// Rasio target dari metadata template: angka, {width,height},
// {ratio:'9:16'}, {ratios:[...]}, string '9:16'/'1080x1920'.
// null bila tidak diketahui — pemanggil wajib jujur, bukan menebak.
export function parsePhotoFitRatio(input) {
  let width = null;
  let height = null;
  const fromPair = (w, h) => {
    const a = Number(w);
    const b = Number(h);
    if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0) { width = a; height = b; }
  };
  if (typeof input === 'number') fromPair(input, 1);
  else if (typeof input === 'string') {
    const match = input.trim().match(/^(\d+(?:\.\d+)?)\s*[:/x×]\s*(\d+(?:\.\d+)?)$/i);
    if (match) fromPair(match[1], match[2]);
    else if (/^\d+(?:\.\d+)?$/.test(input.trim())) fromPair(Number(input), 1);
  } else if (input && typeof input === 'object') {
    fromPair(input.width, input.height);
    if (!width && input.ratio != null) return parsePhotoFitRatio(input.ratio);
    if (!width && Array.isArray(input.ratios)) {
      for (const candidate of input.ratios) {
        const parsed = parsePhotoFitRatio(candidate);
        if (parsed) return parsed;
      }
    }
  }
  if (!width || !height) return null;
  const ratio = width / height;
  if (ratio < MIN_RATIO || ratio > MAX_RATIO) return null;
  return { width, height, ratio };
}

const canvasSize = (ratio, sourceWidth, sourceHeight, maxDimension) => {
  const longest = Math.max(2, Math.min(maxDimension, Math.max(sourceWidth, sourceHeight)));
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  if (ratio >= 1) return { width: even(longest), height: even(longest / ratio) };
  return { width: even(longest * ratio), height: even(longest) };
};

const filterFor = (mode, { width, height }) => {
  if (mode === 'crop') {
    return `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},format=yuvj420p`;
  }
  if (mode === 'fit') {
    return `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,format=yuvj420p`;
  }
  // blur: latar cover + gblur + gelap, foto utuh (decrease) di tengah.
  return '[0:v]split=2[bg][fg];'
    + `[bg]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},gblur=sigma=24,eq=brightness=-0.12:saturation=1.1[bgb];`
    + `[fg]scale=${width}:${height}:force_original_aspect_ratio=decrease[fgs];`
    + '[bgb][fgs]overlay=(W-w)/2:(H-h)/2,format=yuvj420p';
};

// fitPhotoFile(inputPath, { mode, ratio, home, maxBytes?, convertImpl? })
// -> { path, size, cleanup } JPEG hasil proses. mode normal tidak
// dipanggil ke sini (pemanggil memakai file asli).
export async function fitPhotoFile(inputPath, {
  mode, ratio, home, maxBytes = 16 * 1048576, convertImpl = convertMedia,
} = {}) {
  const normalized = normalizePhotoFitMode(mode || 'normal');
  if (!normalized) throw new Error(`Mode foto tidak dikenal: ${mode}. Pilihan: ${PHOTO_FIT_MODES.join(', ')}.`);
  if (normalized === 'normal') throw new Error('fitPhotoFile: mode normal tidak perlu proses');
  const target = parsePhotoFitRatio(ratio);
  if (!target) throw new Error('Rasio template tidak diketahui, jadi foto tidak bisa disesuaikan.');
  let meta;
  try {
    const { readFileSync } = await import('node:fs');
    meta = await new Bun.Image(readFileSync(inputPath)).metadata();
  } catch { throw new Error('Foto tidak terbaca sebagai gambar.'); }
  if (!meta?.width || !meta?.height) throw new Error('Dimensi foto tidak terbaca.');
  const canvas = canvasSize(target.ratio, meta.width, meta.height, MAX_DIMENSION);
  const args = normalized === 'blur'
    ? ['-filter_complex', filterFor(normalized, canvas), '-frames:v', '1', '-q:v', '3']
    : ['-vf', filterFor(normalized, canvas), '-frames:v', '1', '-q:v', '3'];
  return convertImpl({
    inputs: [{ path: inputPath }],
    outputArgs: args,
    ext: 'jpg',
    timeoutMs: 60_000,
    maxOutputBytes: maxBytes,
    home,
  });
}
