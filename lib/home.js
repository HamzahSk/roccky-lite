// Folder "rumah" bot: tempat plugins/, config.json, dan .auth/ berada.
// - Binary compiled (konsep Takashi): folder di samping executable.
// - Dev (`bun index.js`): folder repo (import.meta.dir dari lib/ naik satu).
// - Override eksplisit: env LITE_HOME=/path/ke/folder.
import { basename, dirname, join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

export function liteHome() {
  if (process.env.LITE_HOME) return process.env.LITE_HOME;
  const exe = basename(process.execPath).toLowerCase();
  const isRuntime = exe === 'bun' || exe === 'bun.exe' || exe === 'node' || exe === 'node.exe';
  // Di binary compiled, import.meta.dir menunjuk filesystem virtual Bun
  // (/$bunfs/root) — tidak bisa dipakai untuk file eksternal.
  if (!isRuntime) return dirname(process.execPath);
  return join(import.meta.dir, '..');
}

// config.json eksternal (opsional) di samping binary; env menang atas file.
export function loadConfig(home) {
  let file = {};
  const path = join(home, 'config.json');
  if (existsSync(path)) {
    try { file = JSON.parse(readFileSync(path, 'utf8')); }
    catch (error) { console.error('[lite] config.json tidak valid, diabaikan:', error.message); }
  }
  return {
    phone: String(process.env.BOT_PHONE || file.phone || '').replace(/\D/g, ''),
    prefix: process.env.PREFIX || file.prefix || '.',
  };
}
