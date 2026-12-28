# roccky-lite

Bot WhatsApp **sangat ringan** di atas Bun + [zapo-js](https://zapo.to),
plugin `.js` eksternal lazy + hot-reload, 25 command, nol dependensi
selain zapo-js. Dua mode jalan dari satu codebase:

1. **Mode source — Wispbyte** (rekomendasi server ROCCKY: RAM 562 MB,
   CPU 35%, disk 1 GB): `git pull` + `bun install` + `bun run index.js`
   tiap start, disk ±15 MB. Panduan lengkap: [WISPBYTE.md](WISPBYTE.md).
2. **Mode binary Takashi — Pterodactyl** (RAM 500 MB): satu binary ELF,
   tanpa `node_modules`/install di panel, disk 109 MB.

Budget, angka terukur, dan kriteria lulus spike di [PLAN.md](PLAN.md).
Bukan pengganti roccky_bot — versi lite yang tidak delay di panel kecil:
dispatch O(1), plugin di-import saat pertama dipakai, antrean command
terbatas (3 paralel), media spool ke disk, fitur berat via `fetch` ke
API publik.

## Command

| Kategori | Command |
|---|---|
| basic | `.ping` `.menu` `.buttons` `.list` `.progress` `.help` `.album <url…>` `.poll Q \| A \| B` |
| group | `.antilink on/off` `.welcome on/off` `.groupinfo` `.tagall` (admin) |
| tools | `.cuaca [kota]` `.kurs [jml] USD IDR` `.tr en <teks>` `.wiki <topik>` `.qr <teks>` `.sholat [kota]` |
| media | `.dl <url media>` `.sticker <url>` / reply gambar |
| fun | `.math` `.tebak` `.jawab <jawaban>` |
| owner | `.stats` `.reload` (khusus `OWNER_NUMBER`) |

`.help` dibangun dari header plugin tanpa meng-import semuanya.

## Jalan di Wispbyte (mode source)

Lihat [WISPBYTE.md](WISPBYTE.md): setting `MAIN_FILE`/`AUTO_UPDATE`,
env `BOT_PHONE`/`OWNER_NUMBER`, perbaikan langkah GitHub deploy
(`bun install --production`, tanpa build), pairing, dan update via
restart. Ringkasnya: push GitHub → restart panel → pairing code di
console.

## Jalan di Pterodactyl (mode binary)

Layout folder server:

```
roccky-lite          <- binary (download dari Release, chmod +x)
plugins/*.js         <- plugin eksternal, tambah/hapus file = tambah/hapus fitur
config.json          <- {"phone":"628xxxxxxxxxx","owner":"628xxxxxxxxxx","prefix":"."}
.auth/               <- session + state SQLite (dibuat otomatis, jangan dihapus)
```

1. Download `roccky-lite-linux-x64` dari GitHub Release repo ini
   (panel ARM: `roccky-lite-linux-arm64`), upload, rename jadi
   `roccky-lite`, `chmod +x roccky-lite`.
2. Upload folder `plugins/` dan `config.json` (dari
   `config.example.json`), atau set env `BOT_PHONE` + `OWNER_NUMBER`.
3. Startup command egg Bun: `./roccky-lite`
4. Pairing code muncul di console → WhatsApp > Perangkat tertaut >
   Tautkan dengan nomor telepon.
5. Update = ganti file binary saja; `plugins/`, `config.json`, `.auth/`
   tidak disentuh, session tetap.

## Jalan dev (dari source)

```bash
bun install --production   # 2 paket, 15 MB, deterministik via bun.lock
BOT_PHONE=628xxxxxxxxxx OWNER_NUMBER=628xxxxxxxxxx bun --smol index.js
bun run build              # compile binary linux-x64 ke dist/
bun run build:arm64        # compile binary linux-arm64 ke dist/
```

## Plugin eksternal (lazy)

Taruh file `.js` di `plugins/`, hot-reload otomatis tanpa restart.
Header di baris awal membuat plugin **lazy** — hanya kepalanya di-scan
saat start, file di-import saat command/hook pertama dipakai:

```js
// commands: halo
// category: fun
// description: sapa balik
export default {
  commands: ['halo'],
  async run(ctx) {
    await ctx.client.message.send(ctx.jid, 'halo!');
  },
};
```

Tanpa header `commands:` plugin di-import eager (kompatibel lama).
Hook opsional: deklarasikan `// hooks: message, group` lalu export
`onMessage(ctx)` (dipanggil untuk pesan grup mirip-link) dan/atau
`onGroup(ctx)` (event grup, mis. anggota baru).

Plugin **tanpa import paket npm**; helper host lewat `ctx`:
`{ client, event, jid, sender, senderAlt, isGroup, isOwner, command,
text, state, ui, net, config, prefix, registry, host }`.
`state` = key-value SQLite persisten (cache memori + prepared
statement). `net` = `fetchJson/fetchText/fetchBytes/spool` dengan
timeout + batas ukuran streaming (media ke `.auth/tmp/`, kirim dari
path, wajib `cleanup()`). `ui` = button/list/poll/album/progress/react.

## Cek tanpa WhatsApp

```bash
bun run check              # syntax check semua file
bun run dry                # mock semua command+hook+antrean, tanpa WA/jaringan
./roccky-lite --dry-run    # sama, dari binary di folder bersih
./roccky-lite --version
```

## Aturan ringan

Hanya 2 dependensi. Tanpa sharp/ffmpeg/mongodb/undici/axios/cheerio.
Sticker pakai `Bun.Image` bawaan. Fitur berat lewat `fetch` ke layanan
luar. Detail di [PLAN.md](PLAN.md).
