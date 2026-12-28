import { existsSync, mkdirSync, readdirSync, watch } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Plugin loader konsep Takashi: file .js EKSTERNAL di <home>/plugins/,
// export default { commands: ['ping'], run(ctx) }. Di binary compiled,
// plugin dimuat dari disk lewat dynamic import path absolut — tambah fitur
// tinggal taruh file, hapus tinggal buang file, hot-reload tanpa restart.
// Plugin tidak boleh import paket npm (tidak ada node_modules di panel);
// helper interaktif disediakan host lewat ctx.ui.
export async function loadPlugins(dir) {
  mkdirSync(dir, { recursive: true });
  const map = new Map();
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.js')).sort()) {
    try {
      const mod = await import(`${pathToFileURL(join(dir, file)).href}?t=${Date.now()}`);
      const plugin = mod.default;
      if (!plugin?.commands || typeof plugin.run !== 'function') continue;
      for (const cmd of plugin.commands) {
        const name = String(cmd).toLowerCase();
        if (map.has(name)) console.error(`[plugin] command .${name} bentrok, ${file} menimpa yang lama`);
        map.set(name, plugin);
      }
    } catch (error) {
      console.error(`[plugin] ${file} gagal dimuat:`, error.message);
    }
  }
  return map;
}

export function watchPlugins(dir, onReload) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  let timer;
  watch(dir, () => {
    clearTimeout(timer);
    timer = setTimeout(async () => onReload(await loadPlugins(dir)), 300);
  });
}
