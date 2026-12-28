import { closeSync, existsSync, mkdirSync, openSync, readSync, readdirSync, statSync, watch } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Plugin loader konsep Takashi: file .js EKSTERNAL di <home>/plugins/,
// export default { commands: ['ping'], run(ctx) }. Tambah fitur tinggal
// taruh file, hapus tinggal buang file, hot-reload tanpa restart. Plugin
// tidak boleh import paket npm; helper host lewat ctx (ui, net, state).
//
// REKURSIF (v0.7.0, transisi tahap A->B): dua bentuk didukung bersamaan
//   plugins/<file>.js            kategori dari header // category: lama
//   plugins/<kategori>/<file>.js kategori = nama subfolder (menang atas
//                                header/export category)
// File flat lama tetap jalan selama pemecahan ke subfolder (tahap B)
// belum dilakukan. Urutan scan deterministik: flat dulu, lalu subfolder
// alfabetis — bila command bentrok, yang belakangan menimpa (peringatan
// di console), jadi file subfolder hasil pindahan menang dari sisa flat.
//
// LAZY: file yang baris-baris awalnya memuat header
//   // commands: ping, menu
//   // category: basic          (file flat; subfolder: diabaikan)
//   // description: teks bantuan
//   // hooks: message, group    (opsional)
// hanya di-scan kepalanya (1 KiB) saat start dan baru di-import saat
// command/hook-nya pertama dipakai — startup & RAM idle tidak tumbuh
// mengikuti jumlah fitur (startup 0 plugin termuat). Tanpa header
// commands = eager import (kompatibel plugin lama).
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

// Daftar file plugin: [{ file: 'basic.js'|'basic/menu.js', path,
// folder: null|'basic' }]. Satu level subfolder saja (kategori), file
// non-.js dan folder tersembunyi diabaikan.
function scanPluginFiles(dir) {
  const out = [];
  const names = readdirSync(dir, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const e of names) {
    if (e.isFile() && e.name.endsWith('.js')) {
      out.push({ file: e.name, path: join(dir, e.name), folder: null });
    }
  }
  for (const e of names) {
    if (!e.isDirectory()) continue;
    const sub = join(dir, e.name);
    for (const f of readdirSync(sub).filter((x) => x.endsWith('.js') && !x.startsWith('.')).sort()) {
      out.push({ file: `${e.name}/${f}`, path: join(sub, f), folder: e.name.toLowerCase() });
    }
  }
  return out;
}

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

  for (const { file, path, folder } of scanPluginFiles(dir)) {
    try {
      const header = readHeader(path);
      const declared = splitList(header.commands);
      const entry = {
        file,
        path,
        folder,
        mtimeMs: statSync(path).mtimeMs,
        commands: declared,
        // Subfolder = kategori; file flat = header kategori lama.
        category: folder || (header.category || 'lainnya').toLowerCase(),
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
        if (!folder) entry.category = (plugin.category || entry.category).toLowerCase();
        entry.description = plugin.description || entry.description;
        if (typeof plugin.onMessage === 'function') entry.hooks.add('message');
        if (typeof plugin.onGroup === 'function') entry.hooks.add('group');
        register(entry);
      }
    } catch (error) {
      console.error(`[plugin] ${file} gagal dimuat:`, error.message);
    }
  }

  // Peta kategori -> { commands: [nama unik terurut], entries } dari
  // registry (bukan hardcode menu). Command yang tertimpa duplikat hanya
  // dihitung di entry pemenang agar total = registry.size.
  function categories() {
    const by = new Map();
    for (const entry of entries) {
      const owned = entry.commands.filter((c) => byCommand.get(c) === entry);
      if (!owned.length) continue;
      if (!by.has(entry.category)) by.set(entry.category, { names: new Set(), entries: [] });
      const group = by.get(entry.category);
      group.entries.push(entry);
      for (const c of owned) group.names.add(c);
    }
    return new Map([...by.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([cat, g]) => [cat, { commands: [...g.names].sort(), entries: g.entries }]));
  }

  return {
    entries,
    get size() { return byCommand.size; },
    has: (name) => byCommand.has(name),
    names: () => [...byCommand.keys()],
    entry: (name) => byCommand.get(name),
    categories,
    category: (name) => categories().get(String(name || '').trim().toLowerCase()) || null,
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

// Hot-reload per file: watch folder plugins + tiap subfolder kategori
// (fs.watch recursive tidak portabel di semua runtime/panel). Folder
// kategori baru terdeteksi dari event di root, lalu watcher dipasang
// ulang. Registry baru = entry baru; plugin lama yang sedang jalan tetap
// memakai referensi lamanya sampai selesai (aman, tanpa restart).
export function watchPlugins(dir, onReload) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  let timer;
  let watchers = [];
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try { onReload(await loadPlugins(dir)); }
      catch (error) { console.error('[plugin] reload gagal:', error.message); }
      arm();
    }, 300);
  };
  function arm() {
    for (const w of watchers) { try { w.close(); } catch { /* sudah tutup */ } }
    watchers = [];
    const dirs = [dir];
    try {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory() && !e.name.startsWith('.')) dirs.push(join(dir, e.name));
      }
    } catch { /* folder hilang: watcher root saja */ }
    for (const d of dirs) {
      try {
        const w = watch(d, schedule);
        w.unref?.();
        watchers.push(w);
      } catch { /* subfolder keburu hilang */ }
    }
  }
  arm();
  return {
    close() {
      clearTimeout(timer);
      for (const w of watchers) { try { w.close(); } catch { /* abaikan */ } }
      watchers = [];
    },
  };
}
