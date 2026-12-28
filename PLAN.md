# PLAN — roccky-lite: bot WhatsApp paling ringan untuk panel kecil

Eksperimen terpisah dari roccky_bot. Tujuan: bot WhatsApp yang nyaman dan
tanpa delay di panel kecil pakai **Bun**, tanpa mengorbankan permukaan
interaktif (button/list/edit/album). Sejak v0.3.0 target utamanya server
Wispbyte **ROCCKY** (RAM 562 MB, CPU 35%, disk 1 GB, mode source — lihat
[WISPBYTE.md](WISPBYTE.md)); mode binary Takashi tetap untuk Pterodactyl
RAM 500 MB.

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

- **RAM idle target < 80 MB** (RSS proses, terhubung WhatsApp, tanpa beban)
  = ±14% dari 562 MB Wispbyte; puncak media < 200 MB.
- Disk: mode source ±15 MB (source ±100 KB + node_modules 15 MB) dari
  1 GB; mode binary ~109 MB + plugin/config/.auth kecil.
- CPU 35%: dispatch O(1), plugin lazy (import saat pertama dipakai),
  maks 3 command paralel + antrean 12 (kelebihan ditolak, bukan ditumpuk),
  hook moderasi hanya untuk pesan grup mirip-link.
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
- Dry-run dari source v0.2.0: RSS **26 MB**, 7 pesan mock.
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

## v0.3.0 — adaptasi Wispbyte + fitur lite lengkap (2026-12-28)

- **Mode source direkomendasikan untuk ROCCKY**: startup Wispbyte
  (`git pull` AUTO_UPDATE + `bun install` + `bun run index.js`) cocok
  apa adanya; `bun.lock` ter-commit membuat install deterministik
  (terukur lokal: 88 ms cache hangat, ±0,25 dtk bersih, 2 paket/15 MB).
  `MAIN_FILE="--smol index.js"` terverifikasi jalan lokal lewat
  word-splitting shell, tapi RSS dry-run sama (46–47 MB) — mulai polos.
- **25 command, 6 file plugin lazy** (basic/group/tools/media/fun/owner):
  ping/menu/help/button/list/progress/album/poll, antilink+welcome+
  groupinfo+tagall, cuaca/kurs/translate/wiki/qr/sholat via API publik
  tanpa key, downloader URL spool, sticker `Bun.Image`, kuis math/tebak,
  owner stats/reload (tanpa eval/shell). Semua ter-cover dry-run mock
  (36 pesan, tanpa WA/jaringan): RSS **46–47 MB**, total ±70 ms,
  1 CPU taskset ±54 ms. Binary v0.3.0 di folder bersih: dry-run sama,
  RSS **57 MB**, startup scan plugin 3 ms.
- **No-delay**: saring fromMe/status/newsletter/prefix sebelum kerja apa
  pun, JSON.parse hanya payload button, antrean semaphore 3/12 dengan
  fairness per chat + balasan sibuk ter-throttle, SQLite prepared
  statement + WAL/NORMAL + cache toggle di memori, fetch timeout+cap
  streaming, media spool disk cap 16 MB, GC paksa hanya bila RSS
  > 220 MB (cek ter-throttle), history-sync/link-preview/addon-decrypt
  zapo dimatikan, reconnect backoff sendiri (zapo tidak punya
  auto-reconnect; logout = berhenti + pairing ulang).
- API zapo terverifikasi dari types 1.14.0: event `group` action `add`
  (welcome), `queryGroupMetadata`, send reaction/revoke/poll/media-path,
  mentions + quote contextInfo, edit via `editKey`, `downloadToFile`
  dengan `maxBytes`. Render button/list, pairing, RAM idle terhubung,
  dan durasi `bun install` di CPU 35% **belum terverifikasi live**.
- Isi server ROCCKY saat dicek **berbeda dari repo main** (lib/ versi
  lain, `.wispbyte/deploy.sh` pending, langkah deploy npm install/build
  yang salah) — bereskan sesuai WISPBYTE.md sebelum start pertama.

## v0.4.0 — database MongoDB + fallback lokal (2026-12-28)

- `lib/db.js`: koleksi `users`/`chats`/`groups`/`settings`, API
  get/upsert/inc + settings get/set, doc default lengkap.
- MongoDB primer bila `MONGODB_URI`/`mongoUri` diset (driver lazy,
  pool 3/0, idle 60 dtk, heartbeat 30 dtk, timeout 4 dtk, zlib,
  w:1, primaryPreferred, index unik `id` + `lastSeen` users/chats);
  SQLite `.auth/state.sqlite` selalu mirror/fallback (satu koneksi
  dengan state kv). Degraded = lokal + retry cooldown 60 dtk +
  push doc `dirty` saat reconnect. Bot tetap start bila Mongo mati.
- Jalur pesan: touch ter-throttle 60 dtk/user+chat + coalescing
  increment, cache doc panas TTL 30 dtk cap 256, projection grup
  ringan, tanpa change stream/transaksi/aggregation.
- Command baru `.db` (owner) + `.profile`; `.stats` menampilkan mode
  database. Total 27 command. Skema + panduan Atlas di README/WISPBYTE.

## v0.5.0 — events: anticall, welcome, expiry premium/sewa (2026-12-28)

- Adaptasi pola RTXZY-MD (`_anticall`, `_expired` sewa, `_premium`,
  addprem hari, setwelcome @user/@subject) + roccky_bot (rejectCall+
  block, addprem stacking/permanen, buyprem manual wa.me), kode
  ditulis ulang di `lib/events.js`. Dilewati demi ringan: welcome
  canvas/gambar, antidelete (butuh simpan pesan), afk broadcast,
  expired-check per pesan (diganti scheduler satu timer), limit
  reset interval (diganti lazy per hari WIB saat touch).
- Anticall default ON (owner/premium bebas), peringatan ter-throttle
  + `privacy.blockUser`; zapo-js tidak punya rejectCall.
- Welcome/goodbye template custom + batch join, intro saat bot
  masuk, notifikasi promote/demote/subject/desc (`.groupevent`,
  default OFF; welcome/goodbye default OFF konsisten skema lama).
- Premium/sewa: add/del/list/cek/buyprem, stacking, permanen,
  pengingat H-1, expiry otomatis (premium dicabut+notif; sewa =
  pamit + `group.leaveGroup`). Scheduler scan `listExpiring` dari
  mirror lokal, satu timer unref, recompute tiap perubahan.
- Total 37 command. Dry-run: anticall block/owner-bebas/unblock,
  welcome batch custom, goodbye, promote, addprem/cekprem/listprem/
  buyprem, sewa add/cek, expiry premium+sewa deterministik (jam
  palsu), bot-join intro.

## v0.6.0 — porting fitur roccky_bot (2026-12-28)

- Inventaris 445 nama command; 308 FETCH + 13 APIKEY terport, total
  **386 command / 15 file plugin lazy**, 0 termuat saat startup (8 ms).
- Fondasi interaktif: card thumbnail+tombol, list, progress, media
  vn/ptv/doc/audio/video/img; API publik bersama `lib/apis.js`.
- Nol dep baru; node_modules 22 MB, data kuis 468 KB lazy-load.
- Dry-run 82 pesan mock, RSS 70 MB. Yang tertinggal eksplisit di
  PORTING.md (ffmpeg/session/owner-bahaya).
