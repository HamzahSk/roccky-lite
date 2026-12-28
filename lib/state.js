// State kecil pakai bun:sqlite bawaan runtime — nol dependensi native.
// Satu tabel key-value; cukup untuk counter/flag. Data besar jangan di sini.
import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';

mkdirSync('.auth', { recursive: true });
const db = new Database('.auth/state.sqlite');
db.run('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)');

export const state = {
  get(key, fallback = null) {
    const row = db.query('SELECT v FROM kv WHERE k = ?').get(key);
    return row ? JSON.parse(row.v) : fallback;
  },
  set(key, value) {
    db.run('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v',
      [key, JSON.stringify(value)]);
  },
};
