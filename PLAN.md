# PLAN — roccky-lite: bot WhatsApp paling ringan untuk panel RAM 500 MB

Eksperimen terpisah dari roccky_bot. Tujuan: membuktikan bot WhatsApp yang
nyaman di panel Pterodactyl **RAM 500 MB** pakai **Bun**, tanpa mengorbankan
permukaan interaktif (button/list/edit/album).

## Keputusan: zapo-js, bukan elaina-baileys

Diukur 2026-12-28 di workspace (Bun 1.4.4, `bun add` bersih):

| | zapo-js 1.14.0 | elaina-baileys 1.5.1 (pin roccky_bot) |
|---|---|---|
| Paket terinstall | **1** | 42 |
| Ukuran `node_modules` | **14 MB** | 49 MB |
| Dependensi wajib | nol (store/media opt-in) | banyak (ws, pino, libsignal, dll) |
| Button/list/carousel/form/aiRich | raw proto rakit sendiri; zapo urus stanza + node `<biz>` | builder siap pakai, terbukti live |
| Edit/poll/react/newsletter | typed builder | ada |
| Album | tidak ada API; kirim berurutan | ada |
| Store session | SQLite via `bun:sqlite` (tanpa native addon) | file JSON per key |
| Maintainer | satu orang, rilis mingguan, 332 stars | fork komunitas |

Untuk target "seringan mungkin", zapo-js menang telak di ukuran dan jumlah
dependensi. Harga yang dibayar: payload button/list dirakit manual sebagai
raw `interactiveMessage` (lihat `lib/interactive.js`, bentuknya meniru yang
terbukti render di elaina) dan album dikirim berurutan. Itu pekerjaan sekali
tulis, bukan biaya per fitur.

## Budget ringan (aturan keras repo ini)

- **RAM idle target < 80 MB** (RSS proses, terhubung WhatsApp, tanpa beban).
- **Install target < 50 MB** total (`node_modules` + kode).
- Hanya 2 dependensi: `zapo-js` + `@zapo-js/store-sqlite` (driver `bun`,
  tanpa better-sqlite3/native addon).
- **Dilarang**: sharp, ffmpeg, mongodb, undici/axios, cheerio, pino.
  Pakai `fetch` bawaan Bun, `bun:sqlite` untuk state.
- Fitur berat (render, transcode, AI, scraping besar) **tidak jalan di panel**:
  panggil layanan luar via `fetch` (GitHub CI, CapCut cloud, API publik),
  panel hanya orkestrasi + kirim hasil.
- Media: kirim dari **path file/stream**, jangan Buffer utuh; download media
  masuk ke file spool di disk dengan batas ukuran, hapus setelah kirim.
- Archive pesan/thread/kontak store dimatikan (`'none'`): hemat RAM + disk.
- Satu proses, satu sesi. Multi-sesi bukan tujuan repo ini.

## Angka terukur scaffold (2026-12-28, workspace, belum login WhatsApp)

- Kode scaffold: **36 KB** (tanpa `.git`/`.auth`).
- `zapo-js` saja: **14 MB** `node_modules`, 1 paket.
- Bun kosong `bun --smol`: RSS **13 MB**.
- Dry-run mock (plugin + state + payload button/list/edit, tanpa zapo):
  RSS **26 MB**, 7 pesan mock, syntax check 6/6 file lolos.
- RAM idle terhubung WhatsApp **belum terukur** — itu kriteria spike di panel.

## Panduan panel Pterodactyl (egg Bun, RAM 500 MB)

1. Buat server egg **Bun** (image yolks bun), alokasi RAM 500 MB, disk ≥ 1 GB.
2. Upload/clone repo ini ke folder server.
3. Startup command: `bun install --production && bun --smol index.js`
   (`--smol` = mode hemat memori JSC; valid di Bun 1.4).
   Bila startup command tidak bisa diubah, pakai `package.json` script
   `start` yang sudah berisi perintah yang sama dan arahkan egg ke `index.js`.
4. Env: `BOT_PHONE=628xxxxxxxxxx` (nomor cadangan untuk pairing code),
   opsional `PREFIX=.`.
5. Folder `.auth/` harus persisten (session + state SQLite di sana).
   Jangan hapus saat update; backup sebelum eksperimen berisiko.
6. Pairing: lihat console panel → kode 8 karakter → WhatsApp >
   Perangkat tertaut > Tautkan dengan nomor telepon.
7. Pantau RAM dari panel/` .ping` (melaporkan RSS proses).

## Kriteria lulus spike

Semua harus terbukti di panel + HP asli dengan **nomor cadangan**:

- [ ] Pairing code berhasil, restart server → session pulih tanpa pairing ulang.
- [ ] `.menu` button quick-reply render dan bisa ditap (jawaban masuk sebagai command).
- [ ] `.list` single-select render di chat pribadi **dan** grup.
- [ ] `.progress` satu pesan ter-edit 0→100%.
- [ ] Album (kirim 3 gambar berurutan) tampil sebagai album di penerima.
- [ ] RAM idle terhubung < 80 MB; RAM saat kirim media < 200 MB.
- [ ] Hot-reload: ubah file plugin di panel, command berubah tanpa restart.

Gagal satu saja = catat penyebabnya di sini sebelum lanjut; jangan port fitur
roccky_bot ke sini sebelum spike lulus.

## Tahap berikutnya (setelah spike lulus)

1. Helper media spool + downloader fetch terbatas (host allowlist, cap ukuran).
2. Moderasi grup dasar (antilink, welcome) sebagai plugin.
3. Jembatan fitur berat: trigger GitHub CI / API luar, progress via edit.
4. Baru nilai: fitur roccky_bot mana yang layak punya versi lite.
