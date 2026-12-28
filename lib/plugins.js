import { readdirSync, watch } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Plugin loader paling ringan: file .js di plugins/, export default
// { commands: ['ping'], run(ctx) }. Hot-reload via fs.watch + cache-busting
// query. Tanpa registry rumit, tanpa dependensi.
export async function loadPlugins(dir) {
  const map = new Map();
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    try {
      const mod = await import(`${pathToFileURL(join(dir, file)).href}?t=${Date.now()}`);
      const plugin = mod.default;
      if (!plugin?.commands || typeof plugin.run !== 'function') continue;
      for (const cmd of plugin.commands) map.set(cmd.toLowerCase(), plugin);
    } catch (error) {
      console.error(`[plugin] ${file} gagal dimuat:`, error.message);
    }
  }
  return map;
}

export function watchPlugins(dir, onReload) {
  let timer;
  watch(dir, () => {
    clearTimeout(timer);
    timer = setTimeout(async () => onReload(await loadPlugins(dir)), 300);
  });
}
