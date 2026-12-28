// State kecil pakai bun:sqlite bawaan runtime — nol dependensi native.
// Satu tabel key-value; cukup untuk counter/flag. Data besar jangan di sini.
// File eksternal di <home>/.auth/state.sqlite agar persisten di panel dan
// selamat saat binary diganti (update konsep Takashi).
import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export function createState(home) {
  const dir = join(home, '.auth');
  mkdirSync(dir, { recursive: true });
  const db = new Database(join(dir, 'state.sqlite'));
  db.run('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)');
  return {
    get(key, fallback = null) {
      const row = db.query('SELECT v FROM kv WHERE k = ?').get(key);
      return row ? JSON.parse(row.v) : fallback;
    },
    set(key, value) {
      db.run('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v',
        [key, JSON.stringify(value)]);
    },
  };
}
