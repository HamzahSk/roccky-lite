// Helper jaringan host untuk plugin (ctx.net): fetch dengan timeout +
// batas ukuran streaming, dan spool media ke disk. Aturan ringan:
// - Respons JSON/teks dibaca streaming dan dibatalkan begitu melewati cap,
//   tidak pernah menelan body raksasa ke RAM.
// - Media di-stream ke .auth/tmp/ lalu dikirim dari path file; pemanggil
//   wajib cleanup() setelah kirim (pakai try/finally).
// - Hanya http/https, host privat/lokal literal ditolak (anti-SSRF dasar),
//   redirect diikuti manual maks 5x dan tiap hop dicek ulang.
//
// Transport v0.6.1 (akar masalah banyak scraper "provider berubah"/403):
// - UA default browser realistis (sebelumnya "roccky-lite/0.3" yang
//   dikenali bot-check; roccky_bot memakai UA browser/Mozilla).
// - Accept + Accept-Language ala browser Indonesia.
// - Cookie jar per-alur: net.session() menyimpan Set-Cookie antar langkah
//   DAN antar redirect (token sesi provider seperti y2mate/savefrom
//   mengandalkan ini), dibuang setelah alur selesai. Cookie/authorization
//   tidak diteruskan lintas origin.
// - POST form/JSON kelas satu (postForm/postJson) dengan encoding persis
//   browser, termasuk transisi method redirect ala fetch-spec
//   (301/302/303 POST -> GET tanpa body).
import { createWriteStream, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export const BROWSER_UA = 'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const DEFAULT_HEADERS = {
  'user-agent': BROWSER_UA,
  accept: 'text/html,application/xhtml+xml,application/json;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'accept-language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
};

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

// Cookie jar mini per-alur: Map origin -> Map nama->nilai. Cukup untuk
// token sesi scraper; bukan cookie jar browser penuh (tanpa expiry/path).
function createJar() {
  const byOrigin = new Map();
  return {
    absorb(url, res) {
      const raw = typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : [res.headers.get('set-cookie')].filter(Boolean);
      if (!raw.length) return;
      let jar = byOrigin.get(url.origin);
      if (!jar) { jar = new Map(); byOrigin.set(url.origin, jar); }
      for (const line of raw) {
        const pair = String(line).split(';', 1)[0];
        const eq = pair.indexOf('=');
        if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
    },
    header(url) {
      const jar = byOrigin.get(url.origin);
      if (!jar?.size) return '';
      return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    },
    get size() { return [...byOrigin.values()].reduce((n, j) => n + j.size, 0); },
  };
}

export function createNet({ home, config, fetchImpl = fetch }) {
  const tmpDir = join(home, '.auth', 'tmp');
  let seq = 0;

  // Satu request + redirect manual. jar (opsional) menyerap Set-Cookie tiap
  // hop dan mengirimnya kembali ke origin yang sama.
  async function request(rawUrl, {
    timeoutMs = config.fetchTimeoutMs, headers, method = 'GET', body, jar,
    validateRedirect, signal,
  } = {}) {
    let url = assertPublicUrl(rawUrl);
    // Validator awal opsional dipakai scraper host-lock (CapCut/GPTMail):
    // URL awal dan tiap redirect dicek sebelum request berikutnya jalan.
    if (validateRedirect) validateRedirect(url);
    let verb = String(method).toUpperCase();
    let payload = body;
    const hdrs = { ...DEFAULT_HEADERS };
    for (const [k, v] of Object.entries(headers || {})) hdrs[k.toLowerCase()] = v;
    for (let hop = 0; hop <= 5; hop += 1) {
      const send = { ...hdrs };
      if (jar && !send.cookie) {
        const cookie = jar.header(url);
        if (cookie) send.cookie = cookie;
      }
      const res = await fetchImpl(url, {
        method: verb,
        body: verb === 'GET' || verb === 'HEAD' ? undefined : payload,
        redirect: 'manual',
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
          : AbortSignal.timeout(timeoutMs),
        headers: send,
      });
      jar?.absorb(url, res);
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        await res.body?.cancel().catch(() => {});
        if (hop === 5) throw new Error('terlalu banyak redirect');
        const next = assertPublicUrl(new URL(res.headers.get('location'), url).href);
        if (validateRedirect) validateRedirect(next);
        // Fetch-spec: 303 selalu GET; 301/302 mengubah POST jadi GET.
        if ((res.status === 303 && verb !== 'HEAD')
          || ((res.status === 301 || res.status === 302) && verb === 'POST')) {
          verb = 'GET';
          payload = undefined;
          delete hdrs['content-type'];
          delete hdrs['content-length'];
        }
        if (next.origin !== url.origin) {
          delete hdrs.cookie;
          delete hdrs.authorization;
          delete hdrs['proxy-authorization'];
        }
        url = next;
        continue;
      }
      return { res, url: url.href };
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
        throw new Error('respons melebihi batas ukuran');
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, total);
  }

  function client(jar) {
    async function fetchBytes(url, {
      maxBytes = config.fetchMaxBytes, timeoutMs, headers, method, body,
      validateRedirect, signal,
    } = {}) {
      const { res, url: finalUrl } = await request(url, {
        timeoutMs, headers, method, body, jar, validateRedirect, signal,
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        throw new Error(`HTTP ${res.status} dari ${new URL(url).hostname}`);
      }
      return {
        bytes: await readCapped(res, maxBytes),
        contentType: res.headers.get('content-type') || '',
        status: res.status,
        url: finalUrl,
      };
    }
    return {
      fetchBytes,
      // Respons mentah bounded untuk scraper yang butuh status/headers/
      // Set-Cookie juga pada HTTP error (passport CapCut, GPTMail).
      // Tidak throw hanya karena status >=400; cap/timeout/redirect tetap.
      async requestRaw(url, {
        maxBytes = config.fetchMaxBytes, timeoutMs, headers, method, body,
        validateRedirect, signal,
      } = {}) {
        const { res, url: finalUrl } = await request(url, {
          timeoutMs, headers, method, body, jar, validateRedirect, signal,
        });
        const bytes = await readCapped(res, maxBytes);
        return {
          bytes,
          buffer: bytes,
          contentType: res.headers.get('content-type') || '',
          status: res.status,
          headers: res.headers,
          url: finalUrl,
        };
      },
      async fetchJson(url, opts) {
        const { bytes } = await fetchBytes(url, opts);
        return JSON.parse(bytes.toString('utf8'));
      },
      async fetchText(url, opts) {
        const { bytes } = await fetchBytes(url, opts);
        return bytes.toString('utf8');
      },
      // POST application/x-www-form-urlencoded persis browser (URLSearchParams).
      async postForm(url, fields, opts = {}) {
        const body = fields instanceof URLSearchParams ? fields.toString()
          : new URLSearchParams(fields).toString();
        const { bytes, contentType, status } = await fetchBytes(url, {
          ...opts,
          method: 'POST',
          body,
          headers: {
            'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
            ...opts.headers,
          },
        });
        const text = bytes.toString('utf8');
        return { text, contentType, status, json: () => JSON.parse(text) };
      },
      async postJson(url, data, opts = {}) {
        const { bytes, contentType, status } = await fetchBytes(url, {
          ...opts,
          method: 'POST',
          body: typeof data === 'string' ? data : JSON.stringify(data),
          headers: { 'content-type': 'application/json', ...opts.headers },
        });
        const text = bytes.toString('utf8');
        return { text, contentType, status, json: () => JSON.parse(text) };
      },
    };
  }

  const base = client(null);
  return {
    ...base,
    // Alur multi-langkah dengan cookie jar bersama (token sesi provider).
    // Jar hidup hanya selama objek ini dipakai, lalu dibuang GC.
    session() {
      const jar = createJar();
      return { ...client(jar), jar };
    },
    // Stream URL ke file spool dengan cap; kembalikan path + cleanup.
    async spool(url, {
      maxBytes = config.mediaMaxBytes, timeoutMs = 30_000, ext = '', headers,
      validateRedirect, signal, method, body,
    } = {}) {
      const { res, url: finalUrl } = await request(url, {
        timeoutMs, headers, validateRedirect, signal, method, body,
      });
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
        url: finalUrl,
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
