// Audio WhatsApp (v0.6.2): sniff kontainer dari magic bytes, mimetype
// akurat, dan konversi VN ke OGG/Opus.
//
// Akar masalah "audio/VN tidak bisa diputar" (terverifikasi file asli
// provider 2026-12-28): TikTok music & YT/Spotify = MP3 (ID3) tetapi
// dikirim ptt=true (VN WA wajib OGG/Opus -> gagal decode); audio FB =
// kontainer MP4 (ftyp mp41, m4a) tetapi content-type provider
// "video/mp4" diteruskan apa adanya sebagai mimetype audio. Jadi:
// jangan percaya content-type/ekstensi, sniff byte-nya.
//
// Konversi hanya untuk VN non-Opus dan audio format yang tidak didukung
// WA (webm/wav/flac/aac/unknown). MP3/M4A/OGG biasa TIDAK dikonversi.
// Mesin konversi: ffmpeg statis diunduh SEKALI saat pertama dibutuhkan
// ke .auth/bin/ (bukan di repo, binary Pterodactyl juga bisa), dari
// rilis berversi eugeneware/ffmpeg-static b6.0 (build johnvansickle),
// SHA256 .gz terpin di bawah dan diverifikasi sebelum gunzip+chmod.
// Ukuran unduh: x64 28,9 MB / arm64 25,1 MB; binary hasil 78,7/50,0 MB
// di disk (panel 1 GB, terpakai ~19 MB). Konversi MP3 3 menit -> Opus
// 32k mono terukur 52x realtime 1 core workspace (~3,5 dtk; estimasi
// ~10 dtk di 35% CPU panel), -threads 1 agar tidak merebut CPU bot.
// Hasil konversi di-cache per hash isi file (.auth/tmp/vn-cache,
// cap 50 MB LRU) — tap VN berulang tidak konversi ulang.
// Gagal konversi/unduh -> kirim audio biasa + catatan jujur, tidak
// pernah mengirim VN rusak. Env: FFMPEG_PATH (pakai binary sendiri),
// LITE_FFMPEG=off (matikan unduhan; VN non-opus jadi audio biasa).
import {
  chmodSync, createReadStream, createWriteStream, existsSync, mkdirSync,
  openSync, readSync, closeSync, readdirSync, renameSync, rmSync, statSync,
  utimesSync, writeFileSync, readFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { dirname, join } from 'node:path';
import { liteHome } from '../core/config.js';

const FFMPEG_RELEASE = {
  x64: {
    url: 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-linux-x64.gz',
    sha256: '17c1ae10b52ac499180679fe6ba77e17642390c4eedb0f1e3b0ac045da55128f',
    gzBytes: 28_928_723,
  },
  arm64: {
    url: 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-linux-arm64.gz',
    sha256: '2b708b2d15041d2a192c1db24c7a8a1d24f645a8242dce1c744ff2392b86ada1',
    gzBytes: 25_131_803,
  },
};
const CACHE_CAP_BYTES = 50 * 1024 * 1024;
const CONVERT_MAX_SECONDS = 15 * 60;
const CONVERT_TIMEOUT_MS = 180_000;

// ---------- sniff kontainer ----------
function readRange(path, start, length) {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(length);
    const n = readSync(fd, buf, 0, length, start);
    return buf.subarray(0, n);
  } finally { closeSync(fd); }
}

const MP3_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MP3_RATES = [44100, 48000, 32000];

function mp3Info(path, size, head) {
  let start = 0;
  if (head.subarray(0, 3).toString('latin1') === 'ID3' && head.length >= 10) {
    start = 10 + ((head[6] & 0x7f) << 21 | (head[7] & 0x7f) << 14
      | (head[8] & 0x7f) << 7 | (head[9] & 0x7f));
  }
  const scan = readRange(path, start, Math.min(65536, Math.max(0, size - start)));
  for (let i = 0; i + 4 < scan.length; i += 1) {
    if (scan[i] !== 0xff || (scan[i + 1] & 0xe0) !== 0xe0) continue;
    const version = (scan[i + 1] >> 3) & 3; // 3 = MPEG1
    const layer = (scan[i + 1] >> 1) & 3; // 1 = Layer III
    if (version !== 3 || layer !== 1) continue;
    const bitrate = MP3_BITRATES[(scan[i + 2] >> 4) & 0xf] * 1000;
    const rate = MP3_RATES[(scan[i + 2] >> 2) & 3];
    if (!bitrate || !rate) continue;
    // Xing/Info header: jumlah frame akurat bila ada.
    const xingAt = scan.indexOf('Xing', i) >= 0 && scan.indexOf('Xing', i) < i + 200
      ? scan.indexOf('Xing', i) : scan.indexOf('Info', i);
    if (xingAt > i && xingAt < i + 200 && xingAt + 12 <= scan.length) {
      const flags = scan.readUInt32BE(xingAt + 4);
      if (flags & 1) {
        const frames = scan.readUInt32BE(xingAt + 8);
        if (frames > 0) return { seconds: frames * 1152 / rate };
      }
    }
    return { seconds: (size - start - i) * 8 / bitrate };
  }
  return {};
}

function mp4Info(path, size) {
  // Cari mvhd (timescale+duration) dengan scan chunk, moov bisa di akhir.
  const fd = openSync(path, 'r');
  try {
    const chunk = Buffer.alloc(262144);
    let pos = 0; let tail = Buffer.alloc(0);
    while (pos < size) {
      const n = readSync(fd, chunk, 0, chunk.length, pos);
      if (!n) break;
      const buf = Buffer.concat([tail, chunk.subarray(0, n)]);
      const at = buf.indexOf('mvhd');
      if (at >= 0 && at + 32 <= buf.length) {
        const version = buf[at + 4];
        const timescale = version === 1 ? buf.readUInt32BE(at + 24) : buf.readUInt32BE(at + 16);
        const duration = version === 1
          ? Number(buf.readBigUInt64BE(at + 28)) : buf.readUInt32BE(at + 20);
        if (timescale > 0 && duration > 0) return { seconds: duration / timescale };
        return {};
      }
      tail = buf.subarray(Math.max(0, buf.length - 64));
      pos += n;
    }
  } finally { closeSync(fd); }
  return {};
}

function oggInfo(path, size, head) {
  const opus = head.includes('OpusHead');
  let seconds;
  const tail = readRange(path, Math.max(0, size - 65536), Math.min(65536, size));
  const at = tail.lastIndexOf('OggS');
  if (at >= 0 && at + 14 <= tail.length) {
    const granule = Number(tail.readBigUInt64LE(at + 6));
    if (granule > 0 && granule < 2 ** 53) seconds = granule / (opus ? 48000 : 44100);
  }
  return { opus, seconds };
}

// sniffAudio(path) -> { format, mimetype, seconds?, size }
// format: mp3|m4a|ogg-opus|ogg|wav|webm|flac|aac|unknown
export function sniffAudio(path) {
  const size = statSync(path).size;
  const head = readRange(path, 0, Math.min(4096, size));
  const magic = head.subarray(0, 4).toString('latin1');
  if (magic === 'OggS') {
    const { opus, seconds } = oggInfo(path, size, head);
    return opus
      ? { format: 'ogg-opus', mimetype: 'audio/ogg; codecs=opus', seconds, size }
      : { format: 'ogg', mimetype: 'audio/ogg', seconds, size };
  }
  if (head.subarray(0, 3).toString('latin1') === 'ID3'
    || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0
    && ((head[1] >> 1) & 3) === 1)) {
    return { format: 'mp3', mimetype: 'audio/mpeg', ...mp3Info(path, size, head), size };
  }
  if (head.subarray(4, 8).toString('latin1') === 'ftyp') {
    const brand = head.subarray(8, 12).toString('latin1');
    // mp41/mp42/isom dari FB/IG adalah track audio m4a (DASH) — WA
    // memutarnya sebagai audio/mp4; label video/mp4 membuatnya rusak.
    return {
      format: 'm4a', mimetype: 'audio/mp4', brand, ...mp4Info(path, size), size,
    };
  }
  if (magic === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WAVE') {
    const byteRate = head.length >= 32 ? head.readUInt32LE(28) : 0;
    return {
      format: 'wav', mimetype: 'audio/wav', size,
      seconds: byteRate > 0 ? (size - 44) / byteRate : undefined,
    };
  }
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    return { format: 'webm', mimetype: 'audio/webm', size };
  }
  if (magic === 'fLaC') return { format: 'flac', mimetype: 'audio/flac', size };
  if (head[0] === 0xff && (head[1] & 0xf6) === 0xf0) {
    return { format: 'aac', mimetype: 'audio/aac', size };
  }
  return { format: 'unknown', mimetype: 'application/octet-stream', size };
}

// Waveform kasar deterministik (64 nilai 0-100) bila tidak ada data PCM.
export function pseudoWaveform(seedText) {
  const hash = createHash('sha256').update(String(seedText)).digest();
  const out = new Uint8Array(64);
  for (let i = 0; i < 64; i += 1) {
    const envelope = Math.sin((i / 63) * Math.PI) * 0.55 + 0.45;
    out[i] = Math.max(5, Math.min(100, Math.round(hash[i % 32] / 255 * 100 * envelope)));
  }
  return out;
}

function waveformFromPcmBuckets(buckets) {
  if (!buckets.length) return null;
  const rms = buckets.map(([sum, n]) => (n ? Math.sqrt(sum / n) : 0));
  const max = Math.max(...rms, 1);
  const out = new Uint8Array(64);
  for (let i = 0; i < 64; i += 1) {
    const at = Math.min(rms.length - 1, Math.floor(i / 64 * rms.length));
    out[i] = Math.max(5, Math.min(100, Math.round(rms[at] / max * 100)));
  }
  return out;
}

// ---------- ffmpeg: sistem / env / unduh sekali ----------
let ffmpegPromise = null;

async function ffmpegWorks(bin) {
  try {
    const proc = Bun.spawn([bin, '-hide_banner', '-version'], { stdout: 'ignore', stderr: 'ignore' });
    const timer = setTimeout(() => proc.kill(), 10_000);
    const code = await proc.exited;
    clearTimeout(timer);
    return code === 0;
  } catch { return false; }
}

async function downloadFfmpeg(home) {
  const spec = FFMPEG_RELEASE[process.arch];
  if (!spec) throw new Error(`arsitektur ${process.arch} tidak didukung ffmpeg statis`);
  const binDir = join(home, '.auth', 'bin');
  mkdirSync(binDir, { recursive: true });
  const bin = join(binDir, `ffmpeg-6.0-${process.arch}`);
  if (existsSync(bin) && statSync(bin).size > 10 * 1048576 && await ffmpegWorks(bin)) return bin;
  if (process.env.LITE_FFMPEG === 'off') throw new Error('unduhan ffmpeg dimatikan (LITE_FFMPEG=off)');
  console.log(`[lite] mengunduh ffmpeg statis sekali (${Math.round(spec.gzBytes / 1048576)} MB) untuk konversi VN…`);
  const res = await fetch(spec.url, { signal: AbortSignal.timeout(300_000) });
  if (!res.ok || !res.body) throw new Error(`unduh ffmpeg HTTP ${res.status}`);
  const gzPath = `${bin}.gz.part`;
  const hash = createHash('sha256');
  let received = 0;
  const out = createWriteStream(gzPath);
  try {
    for await (const chunk of res.body) {
      received += chunk.length;
      if (received > spec.gzBytes + 1048576) throw new Error('unduhan ffmpeg melebihi ukuran rilis');
      hash.update(chunk);
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
    }
    await new Promise((resolve, reject) => out.end((e) => (e ? reject(e) : resolve())));
  } catch (error) {
    out.destroy();
    rmSync(gzPath, { force: true });
    throw error;
  }
  if (hash.digest('hex') !== spec.sha256) {
    rmSync(gzPath, { force: true });
    throw new Error('checksum ffmpeg tidak cocok, unduhan dibuang');
  }
  const tmpBin = `${bin}.part`;
  try {
    await pipeline(createReadStream(gzPath), createGunzip(), createWriteStream(tmpBin));
  } catch (error) {
    rmSync(tmpBin, { force: true });
    throw error;
  } finally {
    rmSync(gzPath, { force: true });
  }
  const head = readRange(tmpBin, 0, 4);
  if (!(head[0] === 0x7f && head.toString('latin1', 1, 4) === 'ELF')) {
    rmSync(tmpBin, { force: true });
    throw new Error('binary ffmpeg hasil unduhan bukan ELF');
  }
  chmodSync(tmpBin, 0o755);
  renameSync(tmpBin, bin);
  if (!await ffmpegWorks(bin)) throw new Error('ffmpeg hasil unduhan tidak bisa dijalankan');
  console.log('[lite] ffmpeg statis siap di .auth/bin (sekali unduh, dipakai seterusnya)');
  return bin;
}

export function ensureFfmpeg(home = liteHome()) {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      if (process.env.FFMPEG_PATH) {
        if (await ffmpegWorks(process.env.FFMPEG_PATH)) return process.env.FFMPEG_PATH;
        throw new Error('FFMPEG_PATH tidak bisa dijalankan');
      }
      if (await ffmpegWorks('ffmpeg')) return 'ffmpeg';
      return downloadFfmpeg(home);
    })().catch((error) => { ffmpegPromise = null; throw error; });
  }
  return ffmpegPromise;
}

// ---------- konversi + cache ----------
async function hashFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

function pruneCache(cacheDir) {
  try {
    const files = readdirSync(cacheDir)
      .filter((f) => f.endsWith('.ogg'))
      .map((f) => ({ f, ...statSync(join(cacheDir, f)) }))
      .sort((a, b) => a.mtimeMs - b.mtimeMs);
    let total = files.reduce((a, x) => a + x.size, 0);
    for (const file of files) {
      if (total <= CACHE_CAP_BYTES) break;
      rmSync(join(cacheDir, file.f), { force: true });
      rmSync(join(cacheDir, file.f.replace(/\.ogg$/, '.json')), { force: true });
      total -= file.size;
    }
  } catch { /* cache best-effort */ }
}

const inFlight = new Map();

// convertToOpus(path, { home, convertImpl }) -> { path, seconds, waveform, cached }
// convertImpl(bin, input, output) -> waveform|null (injeksi untuk dry-run).
export async function convertToOpus(path, { home = liteHome(), convertImpl } = {}) {
  const key = await hashFile(path);
  const cacheDir = join(home, '.auth', 'tmp', 'vn-cache');
  mkdirSync(cacheDir, { recursive: true });
  const cachedPath = join(cacheDir, `${key}.ogg`);
  const metaPath = join(cacheDir, `${key}.json`);
  if (existsSync(cachedPath) && statSync(cachedPath).size > 0) {
    const sniff = sniffAudio(cachedPath);
    if (sniff.format === 'ogg-opus') {
      utimesSync(cachedPath, new Date(), new Date());
      let meta = {};
      try { meta = JSON.parse(readFileSync(metaPath, 'utf8')); } catch { /* abaikan */ }
      return {
        path: cachedPath, cached: true,
        seconds: meta.seconds || sniff.seconds,
        waveform: meta.waveform
          ? Uint8Array.from(Buffer.from(meta.waveform, 'base64')) : pseudoWaveform(key),
      };
    }
    rmSync(cachedPath, { force: true });
  }
  if (inFlight.has(key)) return inFlight.get(key);
  const job = (async () => {
    const bin = convertImpl ? 'ffmpeg' : await ensureFfmpeg(home);
    const tmpOut = join(cacheDir, `${key}.part-${process.pid}.ogg`);
    try {
      const waveform = convertImpl
        ? await convertImpl(bin, path, tmpOut)
        : await runFfmpegConvert(bin, path, tmpOut);
      const sniff = sniffAudio(tmpOut);
      if (sniff.format !== 'ogg-opus') throw new Error('hasil konversi bukan OGG/Opus');
      renameSync(tmpOut, cachedPath);
      const finalWaveform = waveform || pseudoWaveform(key);
      writeFileSync(metaPath, JSON.stringify({
        seconds: sniff.seconds,
        waveform: Buffer.from(finalWaveform).toString('base64'),
      }));
      pruneCache(cacheDir);
      return { path: cachedPath, cached: false, seconds: sniff.seconds, waveform: finalWaveform };
    } finally {
      rmSync(tmpOut, { force: true });
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, job);
  return job;
}

async function runFfmpegConvert(bin, input, output) {
  // Satu proses, dua output: OGG/Opus 32k mono + PCM 8k mono ke stdout
  // untuk waveform asli (RMS per detik). -threads 1 menghormati CPU panel.
  const proc = Bun.spawn([bin, '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-threads', '1', '-i', input,
    '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '48000',
    '-c:a', 'libopus', '-b:a', '32k', '-application', 'voip', '-f', 'ogg', '-y', output,
    '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1',
  ], { stdout: 'pipe', stderr: 'pipe' });
  const timer = setTimeout(() => proc.kill(), CONVERT_TIMEOUT_MS);
  const buckets = [];
  let pending = Buffer.alloc(0);
  let sampleInBucket = 0; let sum = 0;
  const stderrPromise = new Response(proc.stderr).text().catch(() => '');
  try {
    for await (const chunk of proc.stdout) {
      const buf = Buffer.concat([pending, chunk]);
      const usable = buf.length - (buf.length % 2);
      for (let i = 0; i < usable; i += 2) {
        const v = buf.readInt16LE(i);
        sum += v * v;
        sampleInBucket += 1;
        if (sampleInBucket >= 8000) { buckets.push([sum, sampleInBucket]); sum = 0; sampleInBucket = 0; }
      }
      pending = buf.subarray(usable);
    }
    if (sampleInBucket > 0) buckets.push([sum, sampleInBucket]);
    const code = await proc.exited;
    if (code !== 0) {
      const stderr = (await stderrPromise).trim().split('\n').at(-1) || '';
      throw new Error(`ffmpeg gagal (exit ${code}) ${stderr}`.slice(0, 200));
    }
  } finally { clearTimeout(timer); }
  return waveformFromPcmBuckets(buckets);
}

const WA_OK_AUDIO = new Set(['mp3', 'm4a', 'ogg', 'ogg-opus']);

// prepareAudioFile(path, { ptt, seconds, home, convertImpl })
// -> { path, mimetype, ptt, seconds, waveform?, converted, fallback?, asDocument? }
// Aturan: VN wajib ogg-opus (konversi bila perlu); audio biasa mp3/m4a/
// ogg apa adanya dengan mimetype hasil sniff; format lain dikonversi ke
// ogg-opus non-ptt; gagal konversi -> audio biasa (ptt dimatikan) atau
// dokumen untuk format tak dikenal, dengan fallback=true untuk catatan.
export async function prepareAudioFile(path, { ptt = false, seconds, home, convertImpl } = {}) {
  const sniff = sniffAudio(path);
  const knownSeconds = seconds > 0 ? seconds : sniff.seconds;
  const base = { path, mimetype: sniff.mimetype, seconds: knownSeconds, converted: false };
  if (ptt && sniff.format === 'ogg-opus') {
    return { ...base, ptt: true, waveform: pseudoWaveform(`${path}:${sniff.size}`) };
  }
  if (!ptt && WA_OK_AUDIO.has(sniff.format)) return { ...base, ptt: false };
  const tooLong = knownSeconds > CONVERT_MAX_SECONDS;
  if (!tooLong) {
    try {
      const converted = await convertToOpus(path, { home, convertImpl });
      return {
        path: converted.path, mimetype: 'audio/ogg; codecs=opus',
        ptt: Boolean(ptt), seconds: converted.seconds || knownSeconds,
        waveform: ptt ? converted.waveform : undefined,
        converted: true, cached: converted.cached,
      };
    } catch (error) {
      console.error('[lite] konversi audio gagal:', error.message);
    }
  }
  if (WA_OK_AUDIO.has(sniff.format)) {
    // VN yang gagal dikonversi: kirim audio biasa yang bisa diputar.
    return { ...base, ptt: false, fallback: true };
  }
  return { ...base, ptt: false, fallback: true, asDocument: true };
}

export const _test = { FFMPEG_RELEASE, CACHE_CAP_BYTES, dirname };
