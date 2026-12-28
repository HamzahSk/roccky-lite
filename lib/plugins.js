import { closeSync, existsSync, mkdirSync, openSync, readSync, readdirSync, statSync, watch } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Plugin loader konsep Takashi: file .js EKSTERNAL di <home>/plugins/,
// export default { commands: ['ping'], run(ctx) }. Tambah fitur tinggal
// taruh file, hapus tinggal buang file, hot-reload tanpa restart. Plugin
// tidak boleh import paket npm; helper host lewat ctx (ui, net, state).
//
// LAZY: file yang baris-baris awalnya memuat header
//   // commands: ping, menu
//   // category: basic
//   // description: teks bantuan
//   // hooks: message, group        (opsional)
// hanya di-scan kepalanya (1 KiB) saat start dan baru di-import saat
// command/hook-nya pertama dipakai — startup & RAM idle tidak tumbuh
// mengikuti jumlah fitur. Tanpa header commands = eager import
// (kompatibel plugin lama).
function readHeader(path) {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(1024);
    const read = readSync(fd, buf, 0, buf.length, 0);
    const head = buf.toString('utf8', 0, read);
    const header = {};
    for (const line of head.split('\n').slice(0, 12)) {
      const match = line.match(/^\/\/\s*(commands|category|description|hooks)\s*:\s*(.+)$/i);
      if (match) header[match[1].toLowerCase()] = match[2].trim();
      else if (line.trim() && !line.trim().startsWith('//')) break;
    }
    return header;
  } finally { closeSync(fd); }
}

const splitList = (value) => String(value || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

export async function loadPlugins(dir) {
  mkdirSync(dir, { recursive: true });
  const entries = [];
  const byCommand = new Map();

  const register = (entry) => {
    entries.push(entry);
    for (const name of entry.commands) {
      if (byCommand.has(name)) console.error(`[plugin] command .${name} bentrok, ${entry.file} menimpa yang lama`);
      byCommand.set(name, entry);
    }
  };

  for (const file of readdirSync(dir).filter((f) => f.endsWith('.js')).sort()) {
    const path = join(dir, file);
    try {
      const header = readHeader(path);
      const declared = splitList(header.commands);
      const entry = {
        file,
        path,
        mtimeMs: statSync(path).mtimeMs,
        commands: declared,
        category: header.category || 'lainnya',
        description: header.description || '',
        hooks: new Set(splitList(header.hooks)),
        plugin: null,
        loading: null,
        lazy: declared.length > 0,
      };
      if (entry.lazy) {
        register(entry);
      } else {
        // Eager (tanpa header): import sekarang, commands dari export.
        const plugin = await importPlugin(entry);
        if (!plugin) continue;
        entry.commands = plugin.commands.map((c) => String(c).toLowerCase());
        entry.category = plugin.category || entry.category;
        entry.description = plugin.description || entry.description;
        if (typeof plugin.onMessage === 'function') entry.hooks.add('message');
        if (typeof plugin.onGroup === 'function') entry.hooks.add('group');
        register(entry);
      }
    } catch (error) {
      console.error(`[plugin] ${file} gagal dimuat:`, error.message);
    }
  }

  async function importPlugin(entry) {
    if (entry.plugin) return entry.plugin;
    if (!entry.loading) {
      entry.loading = import(`${pathToFileURL(entry.path).href}?t=${entry.mtimeMs}`)
        .then((mod) => {
          const plugin = mod.default;
          if (!plugin || typeof plugin.run !== 'function') {
            throw new Error('export default { commands, run } tidak ditemukan');
          }
          entry.plugin = plugin;
          return plugin;
        })
        .catch((error) => { entry.loading = null; throw error; });
    }
    return entry.loading;
  }

  return {
    entries,
    get size() { return byCommand.size; },
    has: (name) => byCommand.has(name),
    names: () => [...byCommand.keys()],
    entry: (name) => byCommand.get(name),
    // Import (sekali) lalu kembalikan plugin untuk command ini.
    async resolve(name) {
      const entry = byCommand.get(name);
      return entry ? importPlugin(entry) : null;
    },
    // Plugin hook yang sudah terdeklarasi di header; di-import saat
    // pertama dibutuhkan (pesan link pertama / event grup pertama).
    async hookPlugins(kind) {
      const out = [];
      for (const entry of entries) {
        if (!entry.hooks.has(kind)) continue;
        try { out.push(await importPlugin(entry)); }
        catch (error) { console.error(`[plugin] hook ${entry.file} gagal:`, error.message); }
      }
      return out;
    },
    loadedCount: () => entries.filter((e) => e.plugin).length,
  };
}

export function watchPlugins(dir, onReload) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  let timer;
  const watcher = watch(dir, () => {
    clearTimeout(timer);
    // Registry baru = entry baru; plugin lama yang sedang jalan tetap
    // memakai referensi lamanya sampai selesai (aman, tanpa restart).
    timer = setTimeout(async () => {
      try { onReload(await loadPlugins(dir)); }
      catch (error) { console.error('[plugin] reload gagal:', error.message); }
    }, 300);
  });
  watcher.unref?.();
  return watcher;
}
