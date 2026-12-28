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

## Konsep Takashi: satu binary, plugin eksternal

Sejak v0.2.0 repo ini mengikuti konsep Takashi: core + zapo-js dicompile
jadi **satu binary ELF** (`bun build --compile --minify`), di panel tidak
ada `node_modules` dan tidak ada install. Yang eksternal di samping binary:
`plugins/*.js` (hot-reload), `config.json`, `.auth/` (session+state SQLite).
Update = ganti binary; session/plugin/config selamat. Plugin tidak import
paket npm; helper interaktif dari host lewat `ctx.ui`.

Trade-off jujur vs Takashi/MBJS: binary Bun membawa runtime Bun utuh,
jadi **109 MB** di disk (gzip ~52 MB) vs Takashi 4,61 MB. `strip` tidak
mengecilkan berarti, `--bytecode` gagal di top-level await. Yang dikejar
di sini bukan ukuran disk melainkan: tanpa install di panel, RAM kerja
kecil, dan core full-source yang bisa dipatch sendiri (binary Takashi
tertutup). MBJS tetap unggul mutlak di ukuran binary.

## Budget ringan (aturan keras repo ini)

- **RAM idle target < 80 MB** (RSS proses, terhubung WhatsApp, tanpa beban).
- Panel: **tanpa install**; disk binary ~109 MB + plugin/config/.auth kecil.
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

## Angka terukur (2026-12-28, workspace, belum login WhatsApp)

- `zapo-js` + store-sqlite: **15 MB** `node_modules` build-time, 2 paket.
- Dry-run dari source: RSS **26 MB**, 7 pesan mock.
- **Binary compiled linux-x64: 109 MB** (113.387.696 byte), ELF x86-64
  dynamically linked glibc; arm64 juga 109 MB. Gzip binary: ~52 MB.
  Banding Takashi 4,61 MB — Bun runtime memang berat di disk.
- Binary di folder bersih **tanpa node_modules** (binary + plugins/ +
  config.json saja): plugin eksternal termuat, dry-run 7 pesan mock,
  **RSS 40 MB**, `--version` startup **0,08 detik**, state SQLite eksternal
  terbuat di `.auth/`. Plugin baru yang ditaruh di folder langsung
  terdeteksi saat start (6 command termasuk `halo` uji).
- RAM idle terhubung WhatsApp **belum terukur** — itu kriteria spike di panel.

## Panduan panel Pterodactyl (egg Bun, RAM 500 MB)

Cara utama — binary, tanpa install:

1. Buat server egg **Bun**, RAM 500 MB, disk ≥ 512 MB (binary 109 MB).
   Egg Bun hanya dipakai sebagai container Linux; binary tidak butuh
   `bun`/`node` terinstall, cukup glibc x86_64 (atau arm64 sesuai panel).
2. Download binary dari GitHub Release (`roccky-lite-linux-x64` /
   `-linux-arm64`, verifikasi `SHA256SUMS.txt`), upload ke folder server,
   rename `roccky-lite`, lalu `chmod +x roccky-lite` (file manager panel
   atau console bila tersedia).
3. Upload `plugins/` (minimal `basic.js`) dan `config.json`
   (`{"phone":"628xxxxxxxxxx","prefix":"."}` dari `config.example.json`),
   atau set env `BOT_PHONE=628xxxxxxxxxx` di panel.
4. Startup command: `./roccky-lite`
5. Pairing: console panel → kode 8 karakter → WhatsApp > Perangkat
   tertaut > Tautkan dengan nomor telepon.
6. `.auth/` persisten (session + state). Update bot = upload binary baru
   menimpa yang lama lalu restart; jangan hapus `.auth/`, `plugins/`,
   `config.json`. Tambah fitur = taruh file di `plugins/`, hot-reload
   tanpa restart.
7. Pantau RAM dari panel/`.ping` (melaporkan RSS proses).

Cara dev dari source (bukan untuk panel produksi):
`bun install --production && BOT_PHONE=628xxx bun --smol index.js`,
build binary sendiri: `bun run build` / `bun run build:arm64`.
Release binary dibangun GitHub Actions (`.github/workflows/release.yml`,
manual atau tag `v*`) untuk x64 + arm64 + checksum.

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
