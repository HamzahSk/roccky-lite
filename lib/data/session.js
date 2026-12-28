// Session cookie per-user terenkripsi (lib/data) — fondasi fitur login
// (.busuu/.duolingo, .capcut sejak v0.11.0; kelak .chatgpt) pola roccky_bot.
//
// Enkripsi: AES-256-GCM (node:crypto), IV acak 12 byte per record, kunci
// HKDF-SHA256 dari sessionSecret owner (env SESSION_SECRET / config.json
// sessionSecret, min. 32 karakter, tidak pernah chat-settable/di-log).
// AAD mengikat service+userId: record yang disalin ke user/service lain
// tidak bisa didekripsi. TIDAK ada fallback plaintext: secret kosong/
// placeholder/terlalu pendek = simpan & baca ditolak jujur; ganti secret =
// session lama tidak terbaca -> user login ulang (SESSION_CORRUPT).
//
// Penyimpanan: tabel kv SQLite lokal (.auth/state.sqlite) key
// `session:<service>:<userId>` berisi {v,iv,tag,data,createdAt} base64.
// Sengaja TIDAK dimirror ke MongoDB: ciphertext tidak menyebar ke cloud,
// dan .auth/ persisten di panel melewati deploy. Plaintext (cookie/
// password) tidak pernah di-log, diecho, atau masuk pesan error.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const MIN_SECRET_LENGTH = 32;
const MAX_PLAINTEXT_LENGTH = 16384;
const RECORD_VERSION = 1;
const PLACEHOLDER = /ganti[-_ ]|change[-_ ]?me|placeholder|your[-_ ]?secret/i;

export class SessionError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SessionError';
    this.code = code;
    this.userError = true; // pesan aman ditampilkan ke user apa adanya
  }
}
const fail = (code, message) => { throw new SessionError(code, message); };

const cleanId = (value, label) => {
  const id = String(value || '').trim();
  if (!id || id.length > 128 || /[\u0000-\u001f\u007f:]/.test(id)) {
    fail('INVALID_INPUT', `ID ${label} tidak valid untuk session.`);
  }
  return id;
};

// createSessions({ state, secret }) — secret dari config.sessionSecret.
// API per (service, userId): assertConfigured/get/set/del/status +
// getJson/setJson untuk metadata non-rahasia yang ikut terenkripsi
// (mis. pilihan kursus Duolingo) tanpa tabel baru.
export function createSessions({ state, secret } = {}) {
  const usable = typeof secret === 'string'
    && secret.trim().length >= MIN_SECRET_LENGTH
    && !PLACEHOLDER.test(secret);

  const keyFor = (service) => Buffer.from(hkdfSync(
    'sha256', secret, `roccky-lite/${service}-session/v1`, 'aes-256-gcm key', 32));

  const assertConfigured = (label = 'fitur login') => {
    if (!usable) {
      fail('SESSION_SECRET_MISSING',
        `sessionSecret belum diatur owner, jadi ${label} belum bisa dipakai. `
        + 'Owner perlu set env SESSION_SECRET (atau sessionSecret di config.json) '
        + 'berisi string acak minimal 32 karakter, lalu restart bot.');
    }
  };

  const storageKey = (service, userId) =>
    `session:${cleanId(service, 'service')}:${cleanId(userId, 'pengguna')}`;
  const aadOf = (service, userId) =>
    Buffer.from(`${service}-session:v1:${userId}`, 'utf8');

  const decodeField = (value, expectedLength) => {
    if (typeof value !== 'string' || !value || value.length > MAX_PLAINTEXT_LENGTH * 2) return null;
    const buffer = Buffer.from(value, 'base64');
    if (expectedLength !== undefined && buffer.length !== expectedLength) return null;
    return buffer.length ? buffer : null;
  };

  return {
    configured: usable,
    assertConfigured,

    // Plaintext session, atau null bila user belum login. Record ada tapi
    // tidak terbaca (rusak/dipindah user/secret diganti) -> throw
    // SESSION_CORRUPT agar plugin minta login ulang, bukan pura-pura logout.
    get(service, userId) {
      const record = state.get(storageKey(service, userId));
      if (!record) return null;
      assertConfigured(`session ${service}`);
      const iv = record.v === RECORD_VERSION ? decodeField(record.iv, 12) : null;
      const tag = iv ? decodeField(record.tag, 16) : null;
      const data = tag ? decodeField(record.data) : null;
      if (!data || data.length > MAX_PLAINTEXT_LENGTH) {
        fail('SESSION_CORRUPT', `Session ${service} tersimpan tidak dapat dibaca. Silakan login ulang.`);
      }
      try {
        const decipher = createDecipheriv('aes-256-gcm', keyFor(service), iv);
        decipher.setAAD(aadOf(service, userId));
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      } catch {
        fail('SESSION_CORRUPT', `Session ${service} tersimpan tidak dapat dibaca. Silakan login ulang.`);
      }
    },

    // Enkripsi dulu baru simpan: plaintext/secret buruk tidak menyentuh
    // session lama. Return { loggedIn, since } tanpa plaintext.
    set(service, userId, plaintext) {
      assertConfigured(`session ${service}`);
      const text = String(plaintext || '');
      if (!text || text.length > MAX_PLAINTEXT_LENGTH) {
        fail('INVALID_INPUT', `Data session ${service} tidak valid atau terlalu besar.`);
      }
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', keyFor(service), iv);
      cipher.setAAD(aadOf(service, userId));
      const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      const record = {
        v: RECORD_VERSION,
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        data: data.toString('base64'),
        createdAt: Date.now(),
      };
      state.set(storageKey(service, userId), record);
      return { loggedIn: true, since: record.createdAt };
    },

    // True bila ada session yang dihapus.
    del(service, userId) {
      const key = storageKey(service, userId);
      if (!state.get(key)) return false;
      state.del(key);
      return true;
    },

    // Keberadaan saja, tanpa dekripsi: { loggedIn, since }.
    status(service, userId) {
      const record = state.get(storageKey(service, userId));
      const loggedIn = Boolean(record && typeof record === 'object'
        && record.v === RECORD_VERSION
        && typeof record.iv === 'string' && typeof record.tag === 'string'
        && typeof record.data === 'string');
      return { loggedIn, since: loggedIn && Number.isFinite(record.createdAt) ? record.createdAt : null };
    },

    getJson(service, userId) {
      const raw = this.get(service, userId);
      if (raw === null) return null;
      try { return JSON.parse(raw); } catch {
        fail('SESSION_CORRUPT', `Session ${service} tersimpan tidak dapat dibaca. Silakan login ulang.`);
      }
    },

    setJson(service, userId, value) {
      return this.set(service, userId, JSON.stringify(value));
    },
  };
}
