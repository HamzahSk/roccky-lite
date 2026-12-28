// Klien render preset Alight Motion lewat GitHub Actions (adaptasi
// roccky_bot lib/amrender.js ke lite). Panel Wispbyte tidak merender:
// bot hanya memicu workflow_dispatch di repo render owner
// (rockyyrec/rockybot-tools, .github/workflows/amrender.yml — salinan
// terbaru di docs/amrender.yml), menunggu run, mengunduh artifact.
//
// Ringan panel 562 MB: polling hemat (interval 10 dtk, satu loop per
// job), artifact di-spool ke file .auth/tmp (bukan Buffer 128 MB),
// zip diekstrak streaming per entry yang diminta saja (parser ZIP
// sendiri + zlib bawaan — nol dependensi baru, roccky_bot memakai
// fflate). Token GitHub hanya header Authorization ke api.github.com,
// tidak pernah di-log/diecho; redirect artifact ke signed URL
// membuang Authorization saat origin berubah.
import { randomUUID } from 'node:crypto';
import {
  createReadStream, createWriteStream, mkdirSync, openSync, readSync,
  closeSync, rmSync, statSync,
} from 'node:fs';
import { join } from 'node:path';
import { createInflateRaw } from 'node:zlib';
import { pipeline } from 'node:stream/promises';

export class AmrenderError extends Error {
  constructor(message, code = 'AMRENDER_ERROR') {
    super(message);
    this.name = 'AmrenderError';
    this.code = code;
    this.userError = true; // pesan aman ditampilkan ke user apa adanya
  }
}

const PRESET_HOSTS = new Set(['alight.link', 'alightcreative.com', 'www.alightcreative.com']);
export const MAX_PRESET_SLOTS = 35;
export const MAX_ARTIFACT_BYTES = 128 * 1024 * 1024;
export const MAX_MP4_BYTES = 100 * 1024 * 1024;
const MAX_JSON_BYTES = 1024 * 1024;
const GITHUB_API = 'https://api.github.com';

const positiveInt = (value, fallback, max = Number.MAX_SAFE_INTEGER) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.min(max, n) : fallback;
};

// Hanya tautan preset resmi Alight Motion HTTPS yang diterima.
export function validatePresetUrl(value) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch {
    throw new AmrenderError('URL preset tidak valid. Gunakan tautan alight.link / alightcreative.com.', 'AMRENDER_BAD_URL');
  }
  if (url.protocol !== 'https:' || !PRESET_HOSTS.has(url.hostname.toLowerCase())
    || url.port || url.username || url.password || url.href.length > 2048) {
    throw new AmrenderError('URL preset harus HTTPS dari alight.link / alightcreative.com.', 'AMRENDER_BAD_URL');
  }
  return url.href;
}

// 'owner/repo', URL github.com/owner/repo(.git)(/...), SSH git@github.com:owner/repo.git.
export function normalizeRepo(value) {
  if (typeof value !== 'string') return null;
  let text = value.trim();
  if (!text) return null;
  const ssh = text.match(/^git@github\.com:([^/]+)\/(.+?)(?:\.git)?$/i);
  if (ssh) text = `${ssh[1]}/${ssh[2]}`;
  else if (/^https?:\/\//i.test(text)) {
    let url;
    try { url = new URL(text); } catch { return null; }
    if (url.hostname.toLowerCase() !== 'github.com' || url.username || url.password) return null;
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    text = `${parts[0]}/${parts[1]}`;
  }
  const match = text.replace(/\.git$/i, '')
    .match(/^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/);
  if (!match || match[2] === '.' || match[2] === '..') return null;
  return { owner: match[1], repo: match[2] };
}

const isPlaceholder = (value) => typeof value !== 'string' || !value.trim()
  || /ganti|placeholder|xxxx|contoh|your[-_ ]/i.test(value);

// Normalisasi config.amrender lite. Token tidak ikut objek hasil
// selain field token untuk klien; missing menyebut yang belum diset.
export function amrenderConfig(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const missing = [];
  const token = typeof source.githubToken === 'string' ? source.githubToken.trim() : '';
  if (isPlaceholder(token) || token.length < 20 || /\s/.test(token)) missing.push('githubToken');
  const repo = normalizeRepo(source.repo || 'rockyyrec/rockybot-tools');
  if (!repo) missing.push('repo');
  const workflow = typeof source.workflow === 'string' && /^[\w.-]+\.ya?ml$/.test(source.workflow.trim())
    ? source.workflow.trim() : 'amrender.yml';
  const branch = typeof source.branch === 'string' && source.branch.trim() && !/\s/.test(source.branch.trim())
    ? source.branch.trim() : 'main';
  const maxRes = Math.min(2160, Math.max(320, positiveInt(source.maxRes, 1080)));
  const defaultRes = Math.min(maxRes, Math.max(320, positiveInt(source.defaultRes, 720)));
  return {
    configured: missing.length === 0,
    missing,
    token: missing.includes('githubToken') ? '' : token,
    owner: repo?.owner || '',
    repo: repo?.repo || '',
    workflow,
    branch,
    defaultRes,
    maxRes,
    fps: Math.min(60, Math.max(1, positiveInt(source.fps, 30))),
    sessionTimeoutMs: positiveInt(source.sessionTimeoutMs, 5 * 60 * 1000, 60 * 60 * 1000),
    inspectTimeoutMs: positiveInt(source.inspectTimeoutMs, 5 * 60 * 1000, 30 * 60 * 1000),
    renderTimeoutMs: positiveInt(source.renderTimeoutMs, 45 * 60 * 1000, 3 * 60 * 60 * 1000),
    maxConcurrentRenders: Math.min(5, Math.max(1, positiveInt(source.maxConcurrentRenders, 2))),
  };
}

// Estimasi dari pengukuran nyata roccky_bot: preset 26,4 dtk di 1080
// butuh render 405 dtk di runner tanpa GPU; skala kuadrat resolusi.
export function estimateRenderSeconds(durationMs, res, fps = 30) {
  const seconds = Math.max(1, (Number(durationMs) || 0) / 1000);
  const fpsScale = Math.min(60, Math.max(1, Number(fps) || 30)) / 30;
  return Math.max(60, Math.round(seconds * 15.3 * fpsScale
    * (Math.min(2160, Math.max(320, res || 720)) / 1080) ** 2));
}

const cleanText = (value, max = 120) => {
  const text = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
  return text ? text.slice(0, max) : null;
};
const cleanRatio = (value) => {
  const match = String(value || '').match(/^(\d{1,3})\s*[:/x]\s*(\d{1,3})$/);
  return match ? `${Number(match[1])}:${Number(match[2])}` : null;
};

// Metadata preset inspect.json divalidasi; field lengkap (xmlFileName,
// ratios, cc, hasAudio, creator, slots[].startMs) opsional — cache
// lama tanpa field itu tetap valid, nilai tak masuk akal dibuang.
export function normalizePresetMetadata(value, presetUrl) {
  if (!value || typeof value !== 'object' || value.ok !== true) {
    throw new AmrenderError('Runner gagal membaca preset. Pastikan tautan preset masih aktif.', 'AMRENDER_INSPECT_FAILED');
  }
  const slotCount = Number(value.slotCount);
  const slots = Array.isArray(value.slots) ? value.slots.slice(0, MAX_PRESET_SLOTS).map((slot) => {
    const startMs = Number(slot?.startMs);
    return {
      type: slot?.type === 'video' ? 'video' : 'image',
      ...(Number.isFinite(startMs) && startMs >= 0 && startMs <= 10 * 60 * 1000
        ? { startMs: Math.round(startMs) } : {}),
    };
  }) : [];
  if (!Number.isSafeInteger(slotCount) || slotCount < 1 || slotCount > MAX_PRESET_SLOTS) {
    throw new AmrenderError(
      `Preset punya ${Number.isFinite(slotCount) ? slotCount : '?'} slot media; bot mendukung 1–${MAX_PRESET_SLOTS} slot.`,
      'AMRENDER_BAD_SLOTS');
  }
  const xmlRaw = cleanText(value.xmlFileName, 200);
  const xmlFileName = xmlRaw && /^[\w.() -]+\.xml$/i.test(xmlRaw.split('/').at(-1))
    ? xmlRaw.split('/').at(-1) : null;
  const ratios = Array.isArray(value.ratios)
    ? [...new Set(value.ratios.map(cleanRatio).filter(Boolean))].slice(0, 8) : [];
  const ccRaw = value.cc && typeof value.cc === 'object' ? value.cc : null;
  const cc = ccRaw && typeof ccRaw.has === 'boolean' ? {
    has: ccRaw.has,
    layers: positiveInt(ccRaw.layers, 0, 500),
    coloring: ccRaw.coloring === true,
  } : null;
  return {
    url: presetUrl,
    title: cleanText(value.title) || 'Preset Alight Motion',
    width: positiveInt(value.width, 0, 10000),
    height: positiveInt(value.height, 0, 10000),
    durationMs: positiveInt(value.durationMs, 0, 10 * 60 * 1000),
    fps: positiveInt(value.fps, 0, 240),
    slotCount,
    slots: slots.length === slotCount ? slots
      : Array.from({ length: slotCount }, () => ({ type: 'image' })),
    xmlFileName,
    ratios,
    cc,
    hasAudio: typeof value.hasAudio === 'boolean' ? value.hasAudio : null,
    creator: cleanText(value.creator, 80),
  };
}

// --- Ekstraksi artifact ZIP streaming (tanpa dependensi) ------------
// Central directory dibaca dari ekor file; tiap entry divalidasi
// (path traversal/absolut/backslash ditolak, jumlah+ukuran total
// dibatasi) SEBELUM didekompresi. Hanya inspect.json/render.json
// (Buffer kecil) dan amrender_out.mp4 (stream ke file spool) diambil.
function readRange(fd, start, length) {
  const buf = Buffer.alloc(length);
  const n = readSync(fd, buf, 0, length, start);
  return buf.subarray(0, n);
}

export function parseZipCentral(zipPath, { maxTotalBytes = MAX_MP4_BYTES + 2 * 1024 * 1024 } = {}) {
  const size = statSync(zipPath).size;
  if (!size) throw new AmrenderError('Artifact render kosong.', 'AMRENDER_ARTIFACT_EMPTY');
  const fd = openSync(zipPath, 'r');
  try {
    const tailLen = Math.min(size, 22 + 65536);
    const tail = readRange(fd, size - tailLen, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i -= 1) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new AmrenderError('Artifact render bukan zip yang valid.', 'AMRENDER_ARTIFACT_ZIP');
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (count > 20 || cdOffset + cdSize > size) {
      throw new AmrenderError('Artifact render melebihi batas ukuran.', 'AMRENDER_ARTIFACT_TOO_LARGE');
    }
    const cd = readRange(fd, cdOffset, cdSize);
    const entries = [];
    let off = 0;
    let totalBytes = 0;
    for (let i = 0; i < count; i += 1) {
      if (off + 46 > cd.length || cd.readUInt32LE(off) !== 0x02014b50) {
        throw new AmrenderError('Artifact render bukan zip yang valid.', 'AMRENDER_ARTIFACT_ZIP');
      }
      const method = cd.readUInt16LE(off + 10);
      const compressedSize = cd.readUInt32LE(off + 20);
      const originalSize = cd.readUInt32LE(off + 24);
      const nameLen = cd.readUInt16LE(off + 28);
      const extraLen = cd.readUInt16LE(off + 30);
      const commentLen = cd.readUInt16LE(off + 32);
      const localOffset = cd.readUInt32LE(off + 42);
      const name = cd.subarray(off + 46, off + 46 + nameLen).toString('utf8');
      off += 46 + nameLen + extraLen + commentLen;
      if (name.endsWith('/')) continue;
      if (!name || name.startsWith('/') || name.includes('\\')
        || name.split('/').some((part) => part === '..' || part === '.')) {
        throw new AmrenderError('Artifact render berisi path tidak aman.', 'AMRENDER_ARTIFACT_PATH');
      }
      totalBytes += originalSize;
      if (totalBytes > maxTotalBytes) {
        throw new AmrenderError('Artifact render melebihi batas ukuran.', 'AMRENDER_ARTIFACT_TOO_LARGE');
      }
      entries.push({ name, method, compressedSize, originalSize, localOffset });
    }
    return entries;
  } finally { closeSync(fd); }
}

async function extractEntry(zipPath, entry, outPath) {
  const fd = openSync(zipPath, 'r');
  let dataStart;
  try {
    const head = readRange(fd, entry.localOffset, 30);
    if (head.length < 30 || head.readUInt32LE(0) !== 0x04034b50) {
      throw new AmrenderError('Artifact render bukan zip yang valid.', 'AMRENDER_ARTIFACT_ZIP');
    }
    dataStart = entry.localOffset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  } finally { closeSync(fd); }
  const source = createReadStream(zipPath, {
    start: dataStart, end: dataStart + entry.compressedSize - 1,
  });
  let written = 0;
  const counter = async function* count(stream) {
    for await (const chunk of stream) {
      written += chunk.length;
      if (written > entry.originalSize + 1024) {
        throw new AmrenderError('Artifact render melebihi batas ukuran.', 'AMRENDER_ARTIFACT_TOO_LARGE');
      }
      yield chunk;
    }
  };
  try {
    if (entry.method === 0) {
      await pipeline(counter(source), createWriteStream(outPath));
    } else if (entry.method === 8) {
      await pipeline(source, createInflateRaw(), counter, createWriteStream(outPath));
    } else {
      throw new AmrenderError('Artifact render memakai kompresi zip yang tidak didukung.', 'AMRENDER_ARTIFACT_ZIP');
    }
  } catch (error) {
    rmSync(outPath, { force: true });
    if (error instanceof AmrenderError) throw error;
    throw new AmrenderError('Artifact render bukan zip yang valid.', 'AMRENDER_ARTIFACT_ZIP');
  }
  if (written !== entry.originalSize) {
    rmSync(outPath, { force: true });
    throw new AmrenderError('Artifact render rusak (ukuran tidak cocok).', 'AMRENDER_ARTIFACT_ZIP');
  }
  return written;
}

// extractArtifactZip(zipPath, { tmpDir }) ->
// { 'inspect.json'?: Buffer, 'render.json'?: Buffer,
//   mp4?: { path, size, cleanup() } }
export async function extractArtifactZip(zipPath, { tmpDir, maxTotalBytes } = {}) {
  const entries = parseZipCentral(zipPath, { maxTotalBytes });
  const wanted = entries.filter((e) => /(?:^|\/)(amrender_out\.mp4|inspect\.json|render\.json)$/.test(e.name));
  const out = {};
  for (const entry of wanted) {
    const base = entry.name.split('/').at(-1);
    if (base === 'amrender_out.mp4') {
      if (entry.originalSize > MAX_MP4_BYTES) {
        throw new AmrenderError('Hasil render terlalu besar untuk dikirim bot.', 'AMRENDER_ARTIFACT_TOO_LARGE');
      }
      mkdirSync(tmpDir, { recursive: true });
      const path = join(tmpDir, `amrender-out-${process.pid}-${randomUUID()}.mp4`);
      const size = await extractEntry(zipPath, entry, path);
      out.mp4 = { path, size, cleanup: () => rmSync(path, { force: true }) };
    } else {
      if (entry.originalSize > MAX_JSON_BYTES) {
        throw new AmrenderError('Hasil runner terlalu besar.', 'AMRENDER_ARTIFACT_TOO_LARGE');
      }
      mkdirSync(tmpDir, { recursive: true });
      const path = join(tmpDir, `amrender-${base}-${randomUUID()}.tmp`);
      try {
        await extractEntry(zipPath, entry, path);
        const fd = openSync(path, 'r');
        try { out[base] = readRange(fd, 0, entry.originalSize); } finally { closeSync(fd); }
      } finally { rmSync(path, { force: true }); }
    }
  }
  return out;
}

const parseJsonFile = (buffer, label) => {
  if (!buffer) return null;
  try { return JSON.parse(buffer.toString('utf8')); } catch {
    throw new AmrenderError(`Hasil ${label} dari runner tidak valid.`, 'AMRENDER_BAD_RESULT');
  }
};

const sleepDefault = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); });

const githubError = (status) => {
  if (status === 401 || status === 403) {
    return new AmrenderError('GitHub menolak token render (401/403). Owner perlu memeriksa GITHUB_TOKEN dan izin Actions pada repo render.', 'AMRENDER_GITHUB_AUTH');
  }
  if (status === 404) {
    return new AmrenderError('Repo/workflow render tidak ditemukan di GitHub (404). Owner perlu memeriksa repo, workflow, dan akses token.', 'AMRENDER_GITHUB_NOT_FOUND');
  }
  if (status === 422) {
    return new AmrenderError('GitHub menolak dispatch workflow (422). Periksa branch/ref dan input workflow di repo render (workflow mungkin perlu di-overwrite versi terbaru).', 'AMRENDER_GITHUB_UNPROCESSABLE');
  }
  if (status === 429) {
    return new AmrenderError('GitHub membatasi permintaan API (429). Coba lagi beberapa menit.', 'AMRENDER_GITHUB_RATE_LIMIT');
  }
  return new AmrenderError(`GitHub API menjawab HTTP ${status}.`, 'AMRENDER_GITHUB_HTTP');
};

// createAmrenderClient(config, { net, tmpDir, fetchImpl?, sleep?, now?,
//   pollIntervalMs? }) — net = ctx.net lite (spool artifact bercap,
//   redirect membuang Authorization lintas origin). fetchImpl hanya
//   untuk tes mock API JSON.
export function createAmrenderClient(config, {
  net, tmpDir, fetchImpl = globalThis.fetch, sleep = sleepDefault,
  now = Date.now, pollIntervalMs = 10_000, findRunTimeoutMs = 3 * 60 * 1000,
} = {}) {
  if (!config?.configured) {
    throw new AmrenderError('Fitur render belum diatur owner (GITHUB_TOKEN).', 'AMRENDER_NOT_CONFIGURED');
  }
  const base = `${GITHUB_API}/repos/${config.owner}/${config.repo}`;
  const headers = {
    authorization: `Bearer ${config.token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
  };

  async function readCapped(res, maxBytes) {
    if (!res.body) return Buffer.alloc(0);
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new AmrenderError('Respons GitHub API terlalu besar.', 'AMRENDER_GITHUB_BAD_JSON');
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, total);
  }

  const apiJson = async (path, { method = 'GET', body, timeoutMs = 30_000 } = {}) => {
    let res;
    try {
      res = await fetchImpl(`${base}${path}`, {
        method,
        headers: body ? { ...headers, 'content-type': 'application/json' } : headers,
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error instanceof AmrenderError) throw error;
      throw new AmrenderError('Tidak bisa menghubungi GitHub API. Coba lagi nanti.', 'AMRENDER_GITHUB_NETWORK');
    }
    const buffer = await readCapped(res, MAX_JSON_BYTES).catch((error) => {
      if (error instanceof AmrenderError) throw error;
      throw new AmrenderError('Tidak bisa menghubungi GitHub API. Coba lagi nanti.', 'AMRENDER_GITHUB_NETWORK');
    });
    if (res.status < 200 || res.status >= 300) throw githubError(res.status);
    if (!buffer.length) return null;
    try { return JSON.parse(buffer.toString('utf8')); } catch {
      throw new AmrenderError('Respons GitHub API tidak valid.', 'AMRENDER_GITHUB_BAD_JSON');
    }
  };

  const dispatch = async (inputs) => {
    const dispatchedAt = now();
    await apiJson(`/actions/workflows/${encodeURIComponent(config.workflow)}/dispatches`, {
      method: 'POST',
      body: { ref: config.branch, inputs },
    });
    return dispatchedAt;
  };

  // Progres opsional: callback melempar tidak menggagalkan render.
  const emitProgress = (onProgress, progress) => {
    if (typeof onProgress !== 'function') return;
    try {
      const result = onProgress(progress);
      if (result?.catch) result.catch(() => {});
    } catch { /* abaikan */ }
  };

  const phaseOf = (run) => {
    if (run?.status === 'completed') return run.conclusion === 'success' ? 'running' : 'failed';
    if (run?.status === 'in_progress') return 'running';
    return 'queued';
  };

  const fetchSteps = async (runId) => {
    try {
      const data = await apiJson(`/actions/runs/${runId}/jobs?per_page=30`);
      const steps = (Array.isArray(data?.jobs) ? data.jobs : [])
        .flatMap((job) => (Array.isArray(job?.steps) ? job.steps : []));
      if (!steps.length) return null;
      const current = steps.find((step) => step?.status === 'in_progress');
      return {
        currentStep: typeof current?.name === 'string' ? current.name.slice(0, 120) : null,
        completedSteps: steps.filter((step) => step?.status === 'completed').length,
        totalSteps: steps.length,
      };
    } catch { return null; }
  };

  // workflow_dispatch tidak mengembalikan run id; run ditemukan lewat
  // run-name memuat request_id unik + jendela waktu dispatch.
  const findRun = async (requestId, dispatchedAt, deadline, report) => {
    while (now() < deadline) {
      const data = await apiJson(
        `/actions/runs?event=workflow_dispatch&branch=${encodeURIComponent(config.branch)}&per_page=100`);
      const runs = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
      const run = runs.find((candidate) => String(candidate?.name || candidate?.display_title || '').includes(requestId)
        && Date.parse(candidate?.created_at || '') >= dispatchedAt - 120_000);
      if (run?.id) return run;
      report({
        phase: 'queued', runStatus: 'queued', conclusion: null,
        currentStep: null, completedSteps: 0, totalSteps: 0,
      });
      await sleep(Math.min(pollIntervalMs, Math.max(0, deadline - now())));
    }
    throw new AmrenderError('Run render tidak ditemukan di GitHub setelah dispatch. Coba lagi nanti.', 'AMRENDER_RUN_NOT_FOUND');
  };

  const waitRun = async (runId, deadline, report) => {
    for (;;) {
      const run = await apiJson(`/actions/runs/${runId}`);
      const steps = run?.status === 'completed' ? null : await fetchSteps(runId);
      report({
        phase: phaseOf(run),
        runStatus: run?.status || null,
        conclusion: run?.conclusion || null,
        currentStep: steps?.currentStep ?? null,
        completedSteps: steps?.completedSteps ?? 0,
        totalSteps: steps?.totalSteps ?? 0,
      });
      if (run?.status === 'completed') {
        if (run.conclusion === 'success') return run;
        throw new AmrenderError(
          `Workflow render di GitHub berakhir dengan status ${run.conclusion || 'gagal'}.`,
          'AMRENDER_RUN_FAILED');
      }
      if (now() >= deadline) {
        report({
          phase: 'failed', runStatus: run?.status || null, conclusion: null,
          currentStep: steps?.currentStep ?? null,
          completedSteps: steps?.completedSteps ?? 0, totalSteps: steps?.totalSteps ?? 0,
        });
        throw new AmrenderError('Render melewati batas waktu tunggu. Hasilnya mungkin tetap selesai di GitHub, tapi bot berhenti menunggu.', 'AMRENDER_TIMEOUT');
      }
      await sleep(Math.min(pollIntervalMs, Math.max(0, deadline - now())));
    }
  };

  const downloadArtifact = async (runId, requestId) => {
    const data = await apiJson(`/actions/runs/${runId}/artifacts?per_page=30`);
    const artifacts = Array.isArray(data?.artifacts) ? data.artifacts : [];
    const artifact = artifacts.find((item) => item?.name === `amrender-${requestId}` && !item.expired);
    if (!artifact?.id) {
      throw new AmrenderError('Artifact hasil render tidak ditemukan (mungkin sudah kedaluwarsa).', 'AMRENDER_ARTIFACT_MISSING');
    }
    // Spool bercap lewat transport lite: redirect ke signed URL
    // membuang Authorization, token tidak ikut ke host artifact.
    let spool;
    try {
      spool = await net.spool(`${base}/actions/artifacts/${artifact.id}/zip`, {
        headers, timeoutMs: 180_000, maxBytes: MAX_ARTIFACT_BYTES, ext: '.zip',
      });
    } catch (error) {
      const status = Number(String(error?.message || '').match(/HTTP (\d{3})/)?.[1]);
      if (status) throw githubError(status);
      if (/terlalu besar|melebihi batas/.test(error?.message || '')) {
        throw new AmrenderError('Hasil render terlalu besar untuk diunduh bot.', 'AMRENDER_ARTIFACT_TOO_LARGE');
      }
      throw new AmrenderError('Gagal mengunduh hasil render dari GitHub.', 'AMRENDER_ARTIFACT_DOWNLOAD');
    }
    try {
      return await extractArtifactZip(spool.path, { tmpDir });
    } finally { spool.cleanup(); }
  };

  // requestId/runId/dispatchedAt dari job pemulihan: run yang sudah
  // ter-dispatch sebelum restart dilanjutkan polling-nya, bukan
  // di-dispatch ulang. onDispatch/onRunFound mencatat identitas run
  // persisten sebelum penantian dimulai.
  const runWorkflow = async ({
    mode, presetUrl, mediaUrls = [], audioUrl = '', res, fps, timeoutMs,
    onProgress, requestId: givenRequestId, runId: givenRunId,
    dispatchedAt: givenDispatchedAt, onDispatch, onRunFound,
  }) => {
    const requestId = givenRequestId || randomUUID();
    const startedAt = now();
    const deadline = startedAt + timeoutMs;
    const report = (progress) => emitProgress(onProgress, {
      ...progress, elapsedMs: Math.max(0, now() - startedAt),
    });
    let run = givenRunId ? { id: givenRunId } : null;
    if (!run && givenDispatchedAt) {
      try {
        run = await findRun(requestId, givenDispatchedAt,
          Math.min(deadline, now() + 30_000), report);
        try { await onRunFound?.(run.id); } catch { /* pencatatan opsional */ }
      } catch (error) {
        if (error?.code !== 'AMRENDER_RUN_NOT_FOUND') throw error;
        run = null;
      }
    }
    if (!run) {
      report({
        phase: 'dispatch', runStatus: null, conclusion: null,
        currentStep: null, completedSteps: 0, totalSteps: 0,
      });
      let dispatchedAt;
      try {
        dispatchedAt = await dispatch({
          mode,
          preset_url: presetUrl,
          media_urls: JSON.stringify(mediaUrls),
          // Hanya bila ada audio pengganti, agar workflow lama di repo
          // render (belum kenal input ini) tetap jalan.
          ...(audioUrl ? { audio_url: audioUrl } : {}),
          res: String(res),
          fps: String(fps),
          request_id: requestId,
        });
      } catch (error) {
        report({
          phase: 'failed', runStatus: null, conclusion: null,
          currentStep: null, completedSteps: 0, totalSteps: 0,
        });
        throw error;
      }
      try { await onDispatch?.({ requestId, dispatchedAt }); } catch { /* opsional */ }
      run = await findRun(requestId, dispatchedAt,
        Math.min(deadline, now() + findRunTimeoutMs), report);
      try { await onRunFound?.(run.id); } catch { /* opsional */ }
    }
    await waitRun(run.id, deadline, report);
    report({
      phase: 'running', runStatus: 'completed', conclusion: 'success',
      currentStep: 'Unduh hasil dari GitHub', completedSteps: 0, totalSteps: 0,
    });
    const files = await downloadArtifact(run.id, requestId);
    report({
      phase: 'completed', runStatus: 'completed', conclusion: 'success',
      currentStep: null, completedSteps: 0, totalSteps: 0,
    });
    return files;
  };

  return {
    async inspectPreset(presetUrl, {
      timeoutMs = config.inspectTimeoutMs, onProgress,
      requestId, runId, dispatchedAt, onDispatch, onRunFound,
    } = {}) {
      const files = await runWorkflow({
        mode: 'inspect', presetUrl, res: config.defaultRes, fps: config.fps,
        timeoutMs, onProgress, requestId, runId, dispatchedAt, onDispatch, onRunFound,
      });
      files.mp4?.cleanup();
      return normalizePresetMetadata(parseJsonFile(files['inspect.json'], 'inspect preset'), presetUrl);
    },
    async renderPreset({
      presetUrl, mediaUrls, audioUrl = '', res, fps = config.fps,
      timeoutMs = config.renderTimeoutMs, onProgress,
      requestId, runId, dispatchedAt, onDispatch, onRunFound,
    }) {
      const files = await runWorkflow({
        mode: 'render', presetUrl, mediaUrls, audioUrl, res, fps,
        timeoutMs, onProgress, requestId, runId, dispatchedAt, onDispatch, onRunFound,
      });
      if (!files.mp4?.size) {
        files.mp4?.cleanup();
        throw new AmrenderError('Runner selesai tapi tidak menghasilkan MP4.', 'AMRENDER_NO_MP4');
      }
      const render = parseJsonFile(files['render.json'], 'render');
      if (render && render.ok !== true) {
        files.mp4.cleanup();
        throw new AmrenderError('Runner melaporkan render gagal.', 'AMRENDER_RENDER_FAILED');
      }
      return {
        mp4: files.mp4, // { path, size, cleanup } — pemanggil wajib cleanup
        render: render ? {
          width: positiveInt(render.width, 0, 10000),
          height: positiveInt(render.height, 0, 10000),
          durationSec: Number(render.durationSec) || 0,
          slotsUsed: positiveInt(render.slotsUsed, 0, MAX_PRESET_SLOTS),
          audioReplaced: render.audioReplaced === true,
          audioNote: cleanText(render.audioNote, 200),
        } : null,
        inspect: files['inspect.json']
          ? normalizePresetMetadata(parseJsonFile(files['inspect.json'], 'inspect preset'), presetUrl)
          : null,
      };
    },
  };
}
