# roccky-lite

Eksperimen bot WhatsApp **paling ringan**: Bun + [zapo-js](https://zapo.to),
target panel Pterodactyl **RAM 500 MB**. Bukan pengganti roccky_bot —
ini spike untuk membuktikan seberapa ringan bot interaktif bisa dibuat.
Budget, perbandingan zapo vs elaina-baileys, panduan panel, dan kriteria
lulus ada di [PLAN.md](PLAN.md).

## Jalan

```bash
bun install --production
BOT_PHONE=628xxxxxxxxxx bun --smol index.js   # nomor cadangan untuk pairing code
```

Pairing code muncul di console. Session tersimpan di `.auth/` (SQLite,
driver `bun:sqlite`, tanpa native addon) — folder itu jangan dihapus.

## Command contoh

| Command | Isi |
|---|---|
| `.ping` | pong + counter + RSS proses |
| `.menu` / `.buttons` | quick-reply button (raw proto) |
| `.list` | single-select list (raw proto) |
| `.progress` | satu pesan diedit 0→100% |

Album: helper `sendAlbum` di `lib/interactive.js` (kirim berurutan).

## Plugin

Taruh file `.js` di `plugins/`, hot-reload otomatis:

```js
export default {
  commands: ['halo'],
  async run(ctx) {
    await ctx.client.message.send(ctx.jid, 'halo!');
  },
};
```

`ctx`: `{ client, event, jid, sender, command, text, state }`.
`state` = key-value SQLite kecil (`lib/state.js`).

## Cek tanpa WhatsApp

```bash
bun run check   # syntax check semua file
bun run dry     # dry-run mock: plugin + payload, tanpa koneksi WA
```

## Aturan ringan

Hanya 2 dependensi. Tanpa sharp/ffmpeg/mongodb/undici. Fitur berat lewat
`fetch` ke layanan luar. Detail di [PLAN.md](PLAN.md).
