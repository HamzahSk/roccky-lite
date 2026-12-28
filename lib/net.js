// Helper jaringan host untuk plugin (ctx.net): fetch dengan timeout +
// batas ukuran streaming, dan spool media ke disk. Aturan ringan:
// - Respons JSON/teks dibaca streaming dan dibatalkan begitu melewati cap,
//   tidak pernah menelan body raksasa ke RAM.
// - Media di-stream ke .auth/tmp/ lalu dikirim dari path file; pemanggil
//   wajib cleanup() setelah kirim (pakai try/finally).
// - Hanya http/https, host privat/lokal literal ditolak (anti-SSRF dasar),
//   redirect diikuti manual maks 3x dan tiap hop dicek ulang.
import { createWriteStream, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const UA = 'roccky-lite/0.3 (+https://github.com/HamzahSk/roccky-lite)';

function assertPublicUrl(raw) {
  const url = new URL(raw); // throw bila tidak valid
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('URL harus http/https');
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const priv = host === 'localhost' || host.endsWith('.local') || host === '::1'
    || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)
    || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    || host === '0.0.0.0';
  if (priv) throw new Error('host lokal/privat tidak diizinkan');
  return url;
}

export function createNet({ home, config, fetchImpl = fetch }) {
  const tmpDir = join(home, '.auth', 'tmp');
  let seq = 0;

  async function request(rawUrl, { timeoutMs = config.fetchTimeoutMs, headers } = {}) {
    let url = assertPublicUrl(rawUrl);
    for (let hop = 0; hop <= 3; hop += 1) {
      const res = await fetchImpl(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'user-agent': UA, accept: '*/*', ...headers },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        await res.body?.cancel().catch(() => {});
        url = assertPublicUrl(new URL(res.headers.get('location'), url).href);
        continue;
      }
      return res;
    }
    throw new Error('terlalu banyak redirect');
  }

  // Baca body dengan cap keras; batalkan stream begitu cap terlampaui.
  async function readCapped(res, maxBytes) {
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`respons terlalu besar (${Math.ceil(declared / 1048576)} MB > batas ${Math.round(maxBytes / 1048576)} MB)`);
    }
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('respons melebihi batas ukuran');
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, total);
  }

  async function fetchBytes(url, { maxBytes = config.fetchMaxBytes, timeoutMs, headers } = {}) {
    const res = await request(url, { timeoutMs, headers });
    if (!res.ok) throw new Error(`HTTP ${res.status} dari ${new URL(url).hostname}`);
    return { bytes: await readCapped(res, maxBytes), contentType: res.headers.get('content-type') || '' };
  }

  return {
    fetchBytes,
    async fetchJson(url, opts) {
      const { bytes } = await fetchBytes(url, opts);
      return JSON.parse(bytes.toString('utf8'));
    },
    async fetchText(url, opts) {
      const { bytes } = await fetchBytes(url, opts);
      return bytes.toString('utf8');
    },
    fetchBytes,
    // Stream URL ke file spool dengan cap; kembalikan path + cleanup.
    async spool(url, { maxBytes = config.mediaMaxBytes, timeoutMs = 30_000, ext = '' } = {}) {
      const res = await request(url, { timeoutMs });
      if (!res.ok) throw new Error(`HTTP ${res.status} dari ${new URL(url).hostname}`);
      const declared = Number(res.headers.get('content-length') || 0);
      if (declared > maxBytes) {
        await res.body?.cancel().catch(() => {});
        throw new Error(`file terlalu besar (${Math.ceil(declared / 1048576)} MB > batas ${Math.round(maxBytes / 1048576)} MB)`);
      }
      mkdirSync(tmpDir, { recursive: true });
      seq += 1;
      const path = join(tmpDir, `spool-${process.pid}-${seq}${ext}`);
      const out = createWriteStream(path);
      const reader = res.body.getReader();
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > maxBytes) throw new Error('file melebihi batas ukuran');
          if (!out.write(value)) await new Promise((r) => out.once('drain', r));
        }
        await new Promise((resolve, reject) => out.end((e) => (e ? reject(e) : resolve())));
      } catch (error) {
        out.destroy();
        await reader.cancel().catch(() => {});
        rmSync(path, { force: true });
        throw error;
      }
      return {
        path,
        size,
        contentType: res.headers.get('content-type') || '',
        cleanup() { rmSync(path, { force: true }); },
      };
    },
    tmpPath(ext = '') {
      mkdirSync(tmpDir, { recursive: true });
      seq += 1;
      return join(tmpDir, `tmp-${process.pid}-${seq}${ext}`);
    },
  };
}
