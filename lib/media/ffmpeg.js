// Fondasi ffmpeg bersama (v0.8.0 ffmpeg pack): binary statis unduh
// sekali + antrean konversi lokal + runner bercap.
//
// Binary: sama persis dengan jalur VN v0.6.2 — ffmpeg statis rilis
// berversi eugeneware/ffmpeg-static b6.0 (build johnvansickle), SHA256
// .gz terpin diverifikasi sebelum gunzip+chmod, disimpan .auth/bin/
// (bukan repo; binary Pterodactyl juga bisa). Env FFMPEG_PATH memakai
// binary sendiri, LITE_FFMPEG=off mematikan unduhan. TIDAK ada ffprobe
// di paket statis itu, jadi probe durasi membaca stderr `ffmpeg -i`.
//
// Ringan panel 562 MB / 35% CPU: antrean GLOBAL maks 1 job ffmpeg
// berjalan (konversi VN di audio.js tetap jalur sendiri karena cache;
// job pack antre di sini), maks 4 menunggu — selebihnya ditolak jujur
// (userError) daripada menumpuk delay. Semua job -threads 1, timeout
// per job (kill), cap ukuran output dicek setelah selesai (file spool
// di .auth/tmp, bukan Buffer), cleanup tmp selalu.
import {
  chmodSync, createReadStream, createWriteStream, existsSync, mkdirSync,
  openSync, readSync, closeSync, renameSync, rmSync, statSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';
import { liteHome } from '../core/config.js';

export const FFMPEG_RELEASE = {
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

function readRange(path, start, length) {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(length);
    const n = readSync(fd, buf, 0, length, start);
    return buf.subarray(0, n);
  } finally { closeSync(fd); }
}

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
  console.log(`[lite] mengunduh ffmpeg statis sekali (${Math.round(spec.gzBytes / 1048576)} MB) untuk konversi media…`);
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

// ---------- antrean konversi: 1 jalan, maks 4 menunggu ----------
export const FFMPEG_MAX_PENDING = 4;
let running = 0;
const waiters = [];

export function ffmpegQueueStats() {
  return { running, pending: waiters.length, maxPending: FFMPEG_MAX_PENDING };
}

export function ffmpegBusyError() {
  return Object.assign(
    new Error('Antrean konversi lagi penuh, coba lagi sebentar ya.'),
    { userError: true, code: 'FFMPEG_BUSY' });
}

async function acquire(onQueued) {
  if (running < 1) { running += 1; return; }
  if (waiters.length >= FFMPEG_MAX_PENDING) throw ffmpegBusyError();
  const position = waiters.length + 1;
  try { onQueued?.(position); } catch { /* progress best-effort */ }
  await new Promise((resolve) => waiters.push(resolve));
  // Slot diserahkan langsung oleh release(): running tetap 1.
}

function release() {
  const next = waiters.shift();
  if (next) next();
  else running = Math.max(0, running - 1);
}

// Jalankan fn di dalam slot antrean (untuk job multi-langkah yang
// harus atomik terhadap job ffmpeg lain).
export async function withFfmpegSlot(onQueued, fn) {
  await acquire(onQueued);
  try { return await fn(); } finally { release(); }
}

// ---------- runner ----------
let tmpSeq = 0;
function tmpOutPath(home, ext) {
  const dir = join(home, '.auth', 'tmp');
  mkdirSync(dir, { recursive: true });
  tmpSeq += 1;
  return join(dir, `ff-${process.pid}-${Date.now()}-${tmpSeq}.${ext}`);
}

async function spawnFfmpeg(bin, args, timeoutMs) {
  const proc = Bun.spawn([bin, ...args], { stdout: 'ignore', stderr: 'pipe' });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; proc.kill(); }, timeoutMs);
  const stderrPromise = new Response(proc.stderr).text().catch(() => '');
  try {
    const code = await proc.exited;
    const stderr = await stderrPromise;
    return { code, stderr, timedOut };
  } finally { clearTimeout(timer); }
}

// convertMedia({ inputs: [{ path, args }], outputArgs, ext, timeoutMs,
//   maxOutputBytes, home, onQueued })
// -> { path, size, ms, cleanup() } — pemanggil wajib cleanup().
// Argumen disusun: -threads 1 di depan (input) dan sebelum output.
export async function convertMedia({
  inputs, outputArgs = [], ext, timeoutMs = 120_000,
  maxOutputBytes = 32 * 1048576, home = liteHome(), onQueued,
} = {}) {
  if (!Array.isArray(inputs) || !inputs.length) throw new Error('convertMedia: inputs kosong');
  if (!/^[a-z0-9]+$/i.test(ext || '')) throw new Error('convertMedia: ext tidak valid');
  return withFfmpegSlot(onQueued, async () => {
    const bin = await ensureFfmpeg(home);
    const outPath = tmpOutPath(home, ext);
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-threads', '1'];
    for (const input of inputs) {
      if (input.args?.length) args.push(...input.args.map(String));
      args.push('-i', input.path);
    }
    args.push(...outputArgs.map(String), '-threads', '1', '-y', outPath);
    const started = performance.now();
    try {
      const { code, stderr, timedOut } = await spawnFfmpeg(bin, args, timeoutMs);
      if (timedOut) {
        throw Object.assign(
          new Error(`Konversi kelamaan (>${Math.round(timeoutMs / 1000)} dtk) dan dihentikan. Coba media lebih pendek.`),
          { userError: true, code: 'FFMPEG_TIMEOUT' });
      }
      if (code !== 0) {
        const detail = stderr.trim().split('\n').at(-1) || '';
        throw Object.assign(new Error(`ffmpeg gagal (exit ${code}) ${detail}`.slice(0, 300)),
          { code: 'FFMPEG_FAILED' });
      }
      const size = existsSync(outPath) ? statSync(outPath).size : 0;
      if (!size) throw Object.assign(new Error('Hasil konversi kosong.'), { code: 'FFMPEG_EMPTY' });
      if (size > maxOutputBytes) {
        throw Object.assign(
          new Error(`Hasil konversi ${(size / 1048576).toFixed(1)} MB melebihi batas ${Math.round(maxOutputBytes / 1048576)} MB.`),
          { userError: true, code: 'FFMPEG_TOO_BIG', size });
      }
      return {
        path: outPath, size, ms: Math.round(performance.now() - started),
        cleanup: () => rmSync(outPath, { force: true }),
      };
    } catch (error) {
      rmSync(outPath, { force: true });
      throw error;
    }
  });
}

// Durasi media dari stderr `ffmpeg -i` (tanpa ffprobe). null bila
// tidak terbaca (gambar statis, format aneh) — pemanggil memutuskan.
export async function probeDuration(path, { home = liteHome(), timeoutMs = 15_000 } = {}) {
  try {
    const bin = await ensureFfmpeg(home);
    const { stderr } = await spawnFfmpeg(bin,
      ['-hide_banner', '-nostdin', '-threads', '1', '-i', path], timeoutMs);
    const match = stderr.match(/Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/);
    if (!match) return null;
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  } catch { return null; }
}

// Ada track audio/video? Dari baris Stream stderr `ffmpeg -i`.
export async function probeStreams(path, { home = liteHome(), timeoutMs = 15_000 } = {}) {
  try {
    const bin = await ensureFfmpeg(home);
    const { stderr } = await spawnFfmpeg(bin,
      ['-hide_banner', '-nostdin', '-threads', '1', '-i', path], timeoutMs);
    return {
      audio: /Stream #\d+:\d+.*: Audio:/.test(stderr),
      video: /Stream #\d+:\d+.*: Video:/.test(stderr),
      duration: (() => {
        const m = stderr.match(/Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/);
        return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
      })(),
    };
  } catch { return { audio: false, video: false, duration: null }; }
}
