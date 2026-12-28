// Tes offline fondasi session terenkripsi (lib/data/session.js).
// Jalankan: bun test test/session.test.js
import { describe, expect, test } from 'bun:test';
import { createSessions, SessionError } from '../lib/data/session.js';

const SECRET = 'secret-tes-acak-panjang-minimal-32-karakter!!';
const fakeState = () => {
  const map = new Map();
  return {
    map,
    get: (k) => (map.has(k) ? map.get(k) : null),
    set: (k, v) => map.set(k, v),
    del: (k) => map.delete(k),
  };
};

describe('session terenkripsi', () => {
  test('set/get roundtrip, ciphertext tidak memuat plaintext', () => {
    const state = fakeState();
    const sessions = createSessions({ state, secret: SECRET });
    expect(sessions.configured).toBe(true);
    const cookie = 'jwt_token=abc.def.ghi; session=rahasia-user';
    const res = sessions.set('duolingo', '628111@s.whatsapp.net', cookie);
    expect(res.loggedIn).toBe(true);
    const stored = JSON.stringify([...state.map.values()]);
    expect(stored).not.toContain('rahasia-user');
    expect(stored).not.toContain('jwt_token');
    expect(sessions.get('duolingo', '628111@s.whatsapp.net')).toBe(cookie);
    expect(sessions.status('duolingo', '628111@s.whatsapp.net').loggedIn).toBe(true);
  });

  test('belum login -> null; del menghapus', () => {
    const sessions = createSessions({ state: fakeState(), secret: SECRET });
    expect(sessions.get('busuu', 'u1')).toBeNull();
    expect(sessions.status('busuu', 'u1')).toEqual({ loggedIn: false, since: null });
    sessions.set('busuu', 'u1', 'cookie=x');
    expect(sessions.del('busuu', 'u1')).toBe(true);
    expect(sessions.get('busuu', 'u1')).toBeNull();
    expect(sessions.del('busuu', 'u1')).toBe(false);
  });

  test('secret salah / diganti -> SESSION_CORRUPT minta login ulang', () => {
    const state = fakeState();
    createSessions({ state, secret: SECRET }).set('busuu', 'u1', 'cookie=x');
    const other = createSessions({ state, secret: 'secret-lain-yang-juga-panjang-32-karakter+' });
    expect(() => other.get('busuu', 'u1')).toThrow(SessionError);
    try { other.get('busuu', 'u1'); } catch (e) {
      expect(e.code).toBe('SESSION_CORRUPT');
      expect(e.message).toContain('login ulang');
      expect(e.message).not.toContain('cookie=x');
    }
  });

  test('record dipindah ke user/service lain tidak terbaca (AAD)', () => {
    const state = fakeState();
    const sessions = createSessions({ state, secret: SECRET });
    sessions.set('duolingo', 'u1', 'jwt_token=a.b.c');
    const record = state.map.get('session:duolingo:u1');
    state.map.set('session:duolingo:u2', record);
    state.map.set('session:busuu:u1', record);
    expect(() => sessions.get('duolingo', 'u2')).toThrow(SessionError);
    expect(() => sessions.get('busuu', 'u1')).toThrow(SessionError);
  });

  test('secret kosong/pendek/placeholder -> menolak jujur, tidak menyimpan', () => {
    for (const secret of ['', 'pendek', 'ganti-dengan-string-acak-panjang-minimal-32-karakter']) {
      const state = fakeState();
      const sessions = createSessions({ state, secret });
      expect(sessions.configured).toBe(false);
      expect(() => sessions.assertConfigured('.busuu')).toThrow(SessionError);
      expect(() => sessions.set('busuu', 'u1', 'cookie=x')).toThrow(SessionError);
      expect(state.map.size).toBe(0);
      try { sessions.set('busuu', 'u1', 'cookie=x'); } catch (e) {
        expect(e.code).toBe('SESSION_SECRET_MISSING');
        expect(e.message).toContain('SESSION_SECRET');
      }
    }
  });

  test('getJson/setJson untuk metadata ikut terenkripsi', () => {
    const sessions = createSessions({ state: fakeState(), secret: SECRET });
    sessions.setJson('duolingo', 'u1', { cookie: 'jwt_token=a.b.c', course: 'en' });
    expect(sessions.getJson('duolingo', 'u1')).toEqual({ cookie: 'jwt_token=a.b.c', course: 'en' });
    expect(sessions.getJson('duolingo', 'u2')).toBeNull();
  });
});
