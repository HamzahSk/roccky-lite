# WISPBYTE.md — roccky-lite di server ROCCKY (mode source)

Panduan deploy roccky-lite ke server Wispbyte **ROCCKY** hasil inspeksi
read-only 2026-12-28: free plan, node FREE-EU-RO-29, **RAM 562 MB, CPU
35%, disk 1 GB**, egg Bun (`ghcr.io/parkervcp/yolks:bun_latest`), 1 port
allocation, database/backup Premium-only, aturan login panel tiap
2 minggu untuk free plan.

Di server ini mode **source** yang direkomendasikan (bukan binary):
startup Wispbyte memang menjalankan `git pull` + `bun install` +
`bun run index.js` tiap start, jadi update cukup push ke GitHub lalu
restart. Disk terpakai ±15 MB (source ±100 KB + `node_modules` 15 MB)
dari 1 GB — jauh lebih hemat dari binary 109 MB, dan tidak perlu upload
file besar lewat file manager.

## ⚠️ Bereskan dulu sebelum start pertama

Saat dicek, isi server **tidak sama** dengan repo `HamzahSk/roccky-lite`
main: `lib/` di server berisi `config.js, connection.js, db.js,
plugin-loader.js, utils.js` (repo: `home.js, plugins.js, state.js,
interactive.js, net.js, queue.js, check.js`), `package.json` server
hanya punya script `start/dev`, ada `.wispbyte/deploy.sh` sekali-jalan
yang menunggu start berikutnya, dan halaman GitHub deploy Wispbyte
menyetel langkah `npm install` + `npm run build` — itu **salah** untuk
repo ini (Bun, tidak ada script build yang perlu jalan di panel).

Urutan aman:

1. **Perbaiki langkah GitHub deploy** di Wispbyte jadi:
   install = `bun install --production`, build = *(kosong / tidak ada)*.
   Jangan `npm install`, jangan `npm run build`.
2. **Hapus/abaikan `.wispbyte/deploy.sh`** yang pending bila isinya
   menimpa file dari versi lama — script itu menghapus dirinya setelah
   jalan sekali, jadi sekali start dengan isi lama = file repo tertimpa.
3. **Samakan isi server dengan repo**: cara terbersih, kosongkan folder
   server (server masih kosong: belum ada `node_modules`, lockfile,
   session, atau `.env`) lalu biarkan GitHub deploy / `git pull`
   mengambil repo apa adanya. Jangan campur file `lib/` versi server
   dengan versi repo.
4. Baru set variabel + env di bawah, lalu start dan pairing.

## Setting panel

Variabel startup egg Bun:

| Variabel | Nilai | Catatan |
|---|---|---|
| `MAIN_FILE` | `index.js` | Default aman. Opsi hemat: `--smol index.js` (lihat bawah). |
| `AUTO_UPDATE` | `1` | `git pull` tiap start = update bot cukup restart. |
| `BUN_PACKAGES` | *(kosong)* | Dependensi sudah di `package.json` + `bun.lock`. |
| `RMBUN_PACKAGES` | *(kosong)* | — |

Environment variable (Startup → Environment, atau `config.json`):

| Env | Wajib | Isi |
|---|---|---|
| `BOT_PHONE` | ya, untuk pairing | Nomor bot cadangan, format `628xxx` |
| `OWNER_NUMBER` | disarankan | Nomor owner untuk `.stats`/`.reload`; kosong = command owner mati |
| `PREFIX` | tidak | Default `.` |
| `CITY` | tidak | Kota default `.cuaca`/`.sholat`, default `Pontianak` |
| `MONGODB_URI` | tidak | URI MongoDB Atlas; kosong = SQLite lokal murni. Rahasia — jangan dibagikan/di-commit |
| `MONGODB_DB` | tidak | Nama database, default `roccky_lite` |
| `SESSION_SECRET` | untuk `.busuu`/`.duolingo`/`.capcut` | String acak min. 32 karakter, kunci enkripsi session cookie per-user (AES-256-GCM). Kosong = fitur login menolak jujur, bot tetap jalan. Rahasia — jangan dibagikan/di-commit/di-chat; menggantinya membuat semua session lama tidak terbaca (user login ulang). Alternatif: `sessionSecret` di `config.json` |
| `AI_GATEWAY_KEY` | untuk `.ai`/`.duolingo auto` | API key gateway OpenAI-compatible. Rahasia — jangan dibagikan/di-commit/di-chat |
| `AI_GATEWAY_URL` | tidak | Base URL gateway, default `https://api.openai.com/v1` |
| `AI_GATEWAY_MODEL` | tidak | Nama model, default `gpt-4o-mini` |
| `GITHUB_TOKEN` | untuk `.amrender`/`.jjam` | Fine-grained PAT repo render `rockyyrec/rockybot-tools` saja (Actions: Read and write, Contents: Read-only). Kosong = fitur render menolak jujur, bot tetap jalan. Rahasia — jangan dibagikan/di-commit/di-chat. Alternatif: `githubToken` di `config.json` |
| `AMRENDER_REPO` | tidak | Repo render `owner/repo`, default `rockyyrec/rockybot-tools` |

### Render Alight Motion (`.amrender`/`.jjam`, v0.10.0)

Render berjalan 100% di GitHub Actions repo render, panel hanya
HTTP + spool hasil (artifact maks 128 MB di `.auth/tmp`, MP4 hasil
maks 100 MB). Syarat aktif:

1. Set env `GITHUB_TOKEN` (lihat tabel di atas).
2. Pastikan `.github/workflows/amrender.yml` di repo render adalah
   versi terbaru — salinannya ada di `docs/amrender.yml` repo ini;
   overwrite file di repo render bila ragu (workflow lama tanpa
   input `audio_url` tetap jalan, tapi fitur audio pengganti butuh
   versi baru).
3. Antrean CI **berbagi dengan roccky_bot** (repo + kuota Actions
   yang sama): render dari dua bot saling mengantre di GitHub.
   Di lite sendiri antrean global maks `maxConcurrentRenders`
   (default 2) berjalan, premium/partner mendahului free, owner
   bypass. Sesi tercatat job persisten SQLite lokal dan dilanjutkan
   otomatis setelah restart (`.jobs` owner menampilkan job aktif).
4. Foto/video/audio user di-upload sementara ke uploader publik
   (catbox/qu.ax/uguu) agar runner bisa mengambilnya.

### Render CapCut (`.capcut`/`.ccrender`, v0.11.0)

Search/detail/download/stalk template gratis untuk semua user;
render + login khusus premium (owner/partner boleh). Syarat aktif:
env `SESSION_SECRET` (lihat tabel) — tanpa itu login/render menolak
jujur. Akun CapCut per-user dibuat otomatis via temp mail GPTMail
(recreate maks 1/jam/user) atau login cookie sendiri di chat
pribadi; session terenkripsi lokal, tidak dimirror Mongo. Render
berjalan di cloud CapCut (panel hanya HTTP + spool MP4 maks 64 MiB,
polling 7 dtk, deadline 10 menit), antrean partner>premium, owner
bypass, maks `capcut.maxConcurrentRenders` (default 2) berjalan,
limit 3/render refund gagal/batal. Template Pro ditolak; foto slot
maks 2 MiB dan di-upload sementara ke uploader publik agar sesi
bisa dilanjutkan setelah restart. Risiko live: render sukses belum
pernah terkonfirmasi, host upload ByteDance per sesi/region bisa
berubah (error menyebut hostname yang ditolak), domain temp-mail
bisa diblokir, IP panel bisa kena captcha/rate-limit.

Sticker audio (`.audiosticker`) sejak v0.11.0 memakai percobaan
ringan fps10/8/6 + track Opus; bila animasi tidak didukung ffmpeg
panel, hasil fallback waveform statis + catatan, bukan error total.

Tentang `--smol`: terverifikasi lokal bahwa
`MAIN_FILE="--smol index.js"` menghasilkan perintah shell
`bun run --smol index.js` dan jalan normal (word-splitting variabel).
Tapi RSS dry-run terukur **sama** dengan/tanpa `--smol` (46–47 MB),
jadi manfaatnya belum terbukti di beban ini — dan belum diketahui
apakah validasi variabel Wispbyte menerima spasi di `MAIN_FILE`.
Rekomendasi: mulai dari `index.js` polos; coba `--smol index.js`
hanya bila panel menerimanya dan bandingkan RSS lewat `.ping`/`.stats`.

## Yang terjadi tiap start

1. Hook `.wispbyte/deploy.sh` bila ada (sekali jalan, lalu menghapus diri).
2. `git pull` bila `AUTO_UPDATE=1`.
3. `bun install {{BUN_PACKAGES}}` bila diisi (kosongkan), lalu
   `bun install` karena ada `package.json`. Dengan `bun.lock`
   ter-commit, install deterministik: terukur lokal 88 ms dari cache
   hangat dan ±0,25 dtk install bersih (2 paket, 15 MB); di CPU 35%
   + jaringan panel tentu lebih lama, tapi tetap hitungan detik.
   Pesan `Blocked 1 postinstall` itu normal: script cek versi Node
   milik zapo-js, tidak dibutuhkan di Bun.
4. `bun run {{MAIN_FILE}}` → bot jalan, plugin di-scan kepalanya saja
   (lazy), zapo-js di-import, koneksi WhatsApp dibuka.

## Pairing

1. Pastikan `BOT_PHONE` terisi nomor cadangan, lalu Start server.
2. Console menampilkan `Pairing code: XXXX-XXXX`.
3. Di HP nomor bot: WhatsApp → Perangkat tertaut → Tautkan dengan
   nomor telepon → masukkan kode.
4. Session tersimpan di `.auth/session.sqlite` — restart berikutnya
   langsung terhubung tanpa pairing ulang. **Jangan hapus `.auth/`**
   kecuali mau pairing ulang. `config.json` dan `.auth/` tidak ikut
   git, jadi `git pull` tidak menimpanya.

## Update

Push ke GitHub → restart server di panel. `AUTO_UPDATE=1` menarik kode
baru, `bun install` menyelaraskan dependensi, session/plugin state
tetap. Ubah file di `plugins/` langsung di panel juga bisa — hot-reload
tanpa restart (tapi perubahan itu tertimpa `git pull` berikutnya bila
file yang sama berubah di repo).

## Database: MongoDB Atlas (opsional) + fallback lokal

Default bot jalan lokal murni (SQLite `.auth/state.sqlite`) — cukup
untuk mulai. Untuk MongoDB primer dengan fallback lokal otomatis:

1. Buat cluster **M0 (free)** di MongoDB Atlas. Node Wispbyte server
   ini di Eropa (FREE-EU-RO), jadi pilih region Atlas Eropa terdekat,
   mis. **eu-central-1 (Frankfurt)** — jangan region Asia/US, latensi
   tiap query ikut jarak.
2. Database Access: buat user khusus bot (password kuat, simpan di
   password manager). Network Access: IP panel Wispbyte bisa berubah
   dan tidak tetap, jadi praktisnya allowlist `0.0.0.0/0` — konsekuensinya
   siapa pun yang tahu URI+password bisa masuk, jadi password harus
   kuat dan URI diperlakukan seperti kunci. Bila IP egress panel
   diketahui tetap, allowlist IP itu saja lebih aman.
3. Di panel: Startup → Environment → tambah `MONGODB_URI` =
   `mongodb+srv://user:password@cluster...mongodb.net/?retryWrites=true`
   (atau `mongoUri` di `config.json`). Restart server.
4. Console harus menampilkan `[lite] database: mongo <host>/roccky_lite
   (+ mirror lokal)`. Cek dari WhatsApp: `.db` (owner).
5. Bila Atlas mati/tidak terjangkau: bot tetap jalan dari SQLite lokal
   (mode `local (mongo degraded)`), reconnect otomatis tiap ±60 dtk,
   tulisan selama degraded di-push saat sambung lagi. Data tidak
   hilang, respons tetap cepat karena mirror lokal + cache doc panas.

Jangan simpan media/base64/file di Mongo (M0 cuma 512 MB dan bikin
query berat) — Mongo hanya untuk doc user/chat/group/setting kecil.
Driver di-import lazy hanya bila URI diset, pool maks 3 koneksi,
jadi RAM panel nyaris tidak berubah saat Mongo mati/tidak diset.

## Budget di server ini

| | Budget | Terukur lokal (2026-12-28) |
|---|---|---|
| RAM idle terhubung | < 80 MB (±14% dari 562 MB) | belum terukur live; dry-run semua fitur RSS 46–47 MB, import zapo-js saja ±96 MB sesaat sebelum GC* |
| RAM puncak media | < 200 MB | media spool ke disk, cap 16 MB/file |
| Disk | source+deps ±15 MB dari 1 GB | `node_modules` 15 MB, source ±100 KB |
| Startup | — | scan plugin ±42 ms; dry-run total ±70 ms (1 CPU taskset ±54 ms) |
| Command paralel | 3, antre maks 12 | kelebihan ditolak dengan balasan sibuk |

\* Angka import zapo-js diukur di proses telanjang tanpa `--smol`/GC;
RSS idle terhubung asli adalah kriteria spike yang harus dibuktikan di
panel lewat `.ping`/`.stats` setelah pairing. Bila idle ternyata
> 80 MB, langkah berikutnya: ukur dengan `MAIN_FILE="--smol index.js"`,
lalu pertimbangkan mode binary (dry-run binary RSS 57 MB).

## Catatan free plan

- **Login panel tiap 2 minggu** agar server free tidak dihapus.
- **AI pass** hanya untuk MCP Wispbyte (mengelola server dari AI),
  bukan untuk bot berjalan. Bot tetap jalan tanpa AI pass; pass hanya
  dibutuhkan saat Riko mengakses server lewat MCP.
- Database/backup panel Premium-only — tidak masalah: session+state
  SQLite file biasa di `.auth/`, backup = download folder itu manual.
- 1 port allocation tidak dipakai bot (koneksi WhatsApp keluar saja).

## Events & expiry (v0.5.0)

- Anticall default ON: penelepon selain owner/premium diperingatkan
  lalu diblokir (zapo-js tanpa rejectCall). `.anticall off` untuk
  mematikan, `.unblock 628xxx` untuk membuka.
- Premium & sewa grup expiry jalan dari scheduler satu timer di
  proses bot — tidak ada cron/polling, nol biaya saat tidak ada yang
  expiring. Sewa habis = bot pamit + keluar grup sendiri.
- Welcome/goodbye/groupevent default OFF per grup, dinyalakan admin
  dengan `.welcome on` dll.

## v0.6.0 — porting fitur

Deploy source otomatis menyertakan `plugins/` (rekursif), `lib/`
(per domain: core/net/data/media/events/dev), `media/`, dan `data/`. `features.hooksAllMessages` default ON (moderasi/afk/quiz
reply); set `false` di config.json bila ingin jalur tercepat. Alias AI
text-gen aktif bila env `AI_GATEWAY_KEY` diset (jangan kirim key di chat).
Provider publik bisa menolak IP panel — error dijawab jujur di chat.
