# roccky-lite

Bot WhatsApp **konsep Takashi** di atas Bun + [zapo-js](https://zapo.to):
**satu binary ELF, tanpa `node_modules`, tanpa `npm install` di panel**,
plugin `.js` eksternal hot-reload. Target panel Pterodactyl egg **Bun**,
RAM 500 MB. Bukan pengganti roccky_bot — spike seberapa ringan bot
interaktif bisa dibuat. Budget, angka terukur, dan kriteria lulus di
[PLAN.md](PLAN.md).

## Jalan di panel (cara utama: binary)

Layout folder server:

```
roccky-lite          <- binary (download dari Release, chmod +x)
plugins/basic.js     <- plugin eksternal, tambah/hapus file = tambah/hapus fitur
config.json          <- {"phone":"628xxxxxxxxxx","prefix":"."}
.auth/               <- session + state SQLite (dibuat otomatis, jangan dihapus)
```

1. Download `roccky-lite-linux-x64` dari GitHub Release repo ini
   (panel ARM: `roccky-lite-linux-arm64`), upload ke folder server,
   rename jadi `roccky-lite`, `chmod +x roccky-lite`.
2. Upload folder `plugins/` dan `config.json` (dari `config.example.json`,
   isi nomor cadangan), atau set env `BOT_PHONE=628xxxxxxxxxx`.
3. Startup command egg Bun: `./roccky-lite`
4. Pairing code muncul di console → WhatsApp > Perangkat tertaut >
   Tautkan dengan nomor telepon.
5. Update = ganti file binary saja. `plugins/`, `config.json`, `.auth/`
   tidak disentuh, session tetap.

Tidak ada `bun install` di panel. Binary membawa runtime Bun + zapo-js
di dalamnya (lihat angka ukuran jujur di PLAN.md).

## Jalan dev (dari source)

```bash
bun install --production
BOT_PHONE=628xxxxxxxxxx bun --smol index.js
bun run build        # compile binary linux-x64 ke dist/
bun run build:arm64  # compile binary linux-arm64 ke dist/
```

## Command contoh

| Command | Isi |
|---|---|
| `.ping` | pong + counter + RSS proses |
| `.menu` / `.buttons` | quick-reply button (raw proto) |
| `.list` | single-select list (raw proto) |
| `.progress` | satu pesan diedit 0→100% |

## Plugin eksternal

Taruh file `.js` di `plugins/` di samping binary, hot-reload otomatis
tanpa restart. Plugin **tanpa import paket npm** (tidak ada
`node_modules` di panel); helper host lewat `ctx.ui`
(`quickReplyMessage`, `listMessage`, `sendAlbum`, `sendProgress`):

```js
export default {
  commands: ['halo'],
  async run(ctx) {
    await ctx.client.message.send(ctx.jid, 'halo!');
  },
};
```

`ctx`: `{ client, event, jid, sender, command, text, state, ui }`.
`state` = key-value SQLite kecil persisten di `.auth/state.sqlite`.

## Cek tanpa WhatsApp

```bash
bun run check              # syntax check semua file
bun run dry                # dry-run mock dari source
./roccky-lite --dry-run    # dry-run binary: plugin eksternal + state, tanpa WA
./roccky-lite --version
```

## Aturan ringan

Hanya 2 dependensi build. Tanpa sharp/ffmpeg/mongodb/undici. Fitur berat
lewat `fetch` ke layanan luar. Detail di [PLAN.md](PLAN.md).
