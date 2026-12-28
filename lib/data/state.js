// State kecil pakai bun:sqlite bawaan runtime — nol dependensi native.
// Satu tabel key-value; cukup untuk counter/flag/toggle. Data besar jangan
// di sini. File eksternal di <home>/.auth/state.sqlite agar persisten di
// panel dan selamat saat binary/source diganti (update).
//
// Ringan di CPU 35%: prepared statement (parse SQL sekali), WAL +
// synchronous=NORMAL (tulis tidak fsync penuh), cache halaman kecil,
// mmap mati, dan cache baca di memori (toggle antilink/welcome dicek
// tanpa menyentuh disk pada jalur pesan).
import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const CACHE_MAX = 512;

export function createState(home) {
  const dir = join(home, '.auth');
  mkdirSync(dir, { recursive: true });
  const db = new Database(join(dir, 'state.sqlite'));
  db.run('PRAGMA journal_mode=WAL');
  db.run('PRAGMA synchronous=NORMAL');
  db.run('PRAGMA cache_size=-256'); // 256 KiB page cache, bukan default 2 MB
  db.run('PRAGMA mmap_size=0');
  db.run('PRAGMA journal_size_limit=1048576');
  db.run('PRAGMA temp_store=MEMORY');
  db.run('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID');
  const qGet = db.query('SELECT v FROM kv WHERE k = ?');
  const qSet = db.query('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v');
  const qDel = db.query('DELETE FROM kv WHERE k = ?');
  const cache = new Map(); // key -> value terparse (termasuk null = tidak ada)

  const remember = (key, value) => {
    if (cache.size >= CACHE_MAX && !cache.has(key)) cache.delete(cache.keys().next().value);
    cache.set(key, value);
  };

  return {
    get(key, fallback = null) {
      if (cache.has(key)) {
        const hit = cache.get(key);
        return hit === null ? fallback : hit;
      }
      const row = qGet.get(key);
      const value = row ? JSON.parse(row.v) : null;
      remember(key, value);
      return value === null ? fallback : value;
    },
    set(key, value) {
      qSet.run(key, JSON.stringify(value));
      remember(key, value);
    },
    del(key) {
      qDel.run(key);
      remember(key, null);
    },
    close() { db.close(); },
    // Handle SQLite yang sama untuk lib/data/db.js (tabel users/chats/groups/
    // settings) — satu koneksi, tidak rebutan WAL dengan kv.
    sqlite: db,
  };
}
