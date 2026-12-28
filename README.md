# roccky-lite

Bot WhatsApp **sangat ringan** di atas Bun + [zapo-js](https://zapo.to),
plugin `.js` eksternal lazy + hot-reload, **386 command** (porting
roccky_bot, lihat [PORTING.md](PORTING.md)), database
MongoDB (opsional) + fallback SQLite lokal. Dua mode jalan dari satu codebase:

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
| basic | `.ping` `.menu` `.buttons` `.list` `.progress` `.help` `.album <url…>` `.poll Q \| A \| B` `.profile` |
| group | `.antilink on/off` `.welcome on/off` `.groupinfo` `.tagall` (admin) |
| tools | `.cuaca [kota]` `.kurs [jml] USD IDR` `.tr en <teks>` `.wiki <topik>` `.qr <teks>` `.sholat [kota]` |
| media | `.dl <url media>` `.sticker <url>` / reply gambar |
| fun | `.math` `.tebak` `.jawab <jawaban>` |
| owner | `.stats` `.reload` `.db` (khusus `OWNER_NUMBER`) |

`.menu`/`.help` interaktif **satu pesan**: header thumbnail + info user
(status premium/free, limit, level/XP) + info bot (versi, total command,
uptime, mode database), tombol Profile/Premium, dan list (section Cepat:
All Menu, Owner, Ping; section Kategori dari registry — tap kategori →
list command → tap command → help command). Thumbnail header: default
URL `https://raw.githubusercontent.com/HamzahSk/Aiyam-media/main/undefined/1754816025167.jpeg`;
override lewat `menuImage` di config.json (URL http/https atau path
lokal; kosong = header teks saja), env `MENU_IMAGE` menang atas config.
URL/path gagal → fallback `media/profile.jpg` lokal → header teks;
gambar >512 KB di-resize, descriptor upload di-cache (TTL 6 jam). `.allmenu [kategori]` teks lengkap buat copy;
`.command` list interaktif per kategori. Kategori plugin (subfolder `plugins/<kategori>/`, satu file per fitur):
main, download, explore, maker, tools, stalker, ai, quiz, group, admin,
user, fun, media, owner — peta struktur di [ARCHITECTURE.md](ARCHITECTURE.md),
detail porting + yang belum bisa ringan di [PORTING.md](PORTING.md).

## Database (MongoDB + fallback lokal)

Tanpa konfigurasi apa pun bot jalan **lokal murni**: SQLite
`.auth/state.sqlite` (file yang sama dengan state kv, satu koneksi).
Set env `MONGODB_URI` (atau `mongoUri` di `config.json`) untuk
menjadikan **MongoDB primer**; SQLite tetap **mirror/fallback**:

- Tulis dual-write (Mongo + lokal). Mongo mati di tengah jalan →
  operasi dilayani lokal, mode jadi `local (mongo degraded)`,
  reconnect dicoba setelah cooldown 60 dtk (dicek saat operasi
  berikutnya, tanpa interval). Tulis saat degraded ditandai `dirty`
  dan di-push saat reconnect — tidak hilang.
- Mongo tidak terjangkau saat start → bot tetap start lokal + log
  jujur. URI tidak pernah di-log (hanya host/db ter-masking).
- Driver `mongodb` di-import **lazy hanya bila URI diset** — tanpa URI
  biaya RAM nol. Tuning ringan: pool maks 3/min 0, koneksi idle
  ditutup 60 dtk, heartbeat 30 dtk, timeout 4 dtk, kompresor
  zstd/zlib (zlib bawaan; zstd native tidak dipasang), `w:1`,
  `primaryPreferred`, cache doc panas TTL 30 dtk cap 256, touch
  per pesan ter-throttle 60 dtk + increment di-coalesce.
  Tanpa change stream/transaksi/aggregation di jalur pesan.
- Nama database: `MONGODB_DB` / `mongoDb`, default `roccky_lite`.

Koleksi (index unik `id`; `lastSeen` di users/chats saja):

| Koleksi | Isi utama |
|---|---|
| `users` | `id` (JID), `name`, `premium`, `premiumUntil`, `limit`, `xp`, `level`, `money`, `banned`, `warn`, `registered`, `afk`, `afkReason`, `commandCount`, `createdAt`, `lastSeen` |
| `chats` | `id`, `isGroup`, `name`, `antilink`, `welcome`, `goodbye`, `mute`, `banned`, `messageCount`, `createdAt`, `lastSeen` |
| `groups` | `id`, `subject`, `desc`, `owner`, `participants`, `admins`, `memberCount`, toggle moderasi, `createdAt`, `updatedAt` |
| `settings` | doc `global`: `mode`, `autoread`, `autotyping`, `anticall`, `prefix`, + key bebas |

API plugin: `ctx.db.users.get/upsert/inc`, sama untuk `chats`/`groups`,
`ctx.db.settings.get(key, fallback)/set(key, value)`, `ctx.db.mode()`,
`ctx.db.stats()`. `get()` id baru mengembalikan doc default lengkap
(belum tersimpan). Cek live: `.db` (owner) dan `.profile`.

Panduan Atlas (region, allowlist, M0) di [WISPBYTE.md](WISPBYTE.md).
Jangan simpan media/base64 di Mongo — doc kecil saja.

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
plugins/             <- plugin eksternal rekursif: *.js flat dan/atau
                        <kategori>/*.js (kategori = nama subfolder)
lib/                 <- di-import plugin/scraper saat runtime (net/scrapers/** dll)
media/               <- fallback thumbnail menu (profile.jpg)
data/                <- data kuis
config.json          <- {"phone":"628xxxxxxxxxx","owner":"628xxxxxxxxxx","prefix":"."}
.auth/               <- session + state SQLite (dibuat otomatis, jangan dihapus)
```

1. Download `roccky-lite-linux-x64` dari GitHub Release repo ini
   (panel ARM: `roccky-lite-linux-arm64`), upload, rename jadi
   `roccky-lite`, `chmod +x roccky-lite`.
2. Upload `roccky-lite-assets.tar.gz` dari Release (isi `plugins/`,
   `lib/`, `media/`, `data/`, `config.example.json`), ekstrak di samping
   binary, buat `config.json` dari contohnya, atau set env
   `BOT_PHONE` + `OWNER_NUMBER`.
3. Startup command egg Bun: `./roccky-lite`
4. Pairing code muncul di console → WhatsApp > Perangkat tertaut >
   Tautkan dengan nomor telepon.
5. Update = ganti binary + assets (`plugins/`/`lib/`/`media/`/`data/`);
   `config.json` dan `.auth/` tidak disentuh, session tetap.

## Jalan dev (dari source)

```bash
bun install --production   # 2 paket, 15 MB, deterministik via bun.lock
BOT_PHONE=628xxxxxxxxxx OWNER_NUMBER=628xxxxxxxxxx bun --smol index.js
bun run build              # compile binary linux-x64 ke dist/
bun run build:arm64        # compile binary linux-arm64 ke dist/
```

## Plugin eksternal (lazy)

Taruh file `.js` di `plugins/` (flat, kategori dari header
`// category:`) atau `plugins/<kategori>/` (kategori = nama subfolder,
menang atas header) — loader rekursif, hot-reload per file tanpa
restart. Keduanya boleh campur selama transisi.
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
text, state, db, events, ui, net, config, prefix, registry, host }`.
`state` = key-value SQLite persisten (cache memori + prepared
statement). `net` = `fetchJson/fetchText/fetchBytes/spool` dengan
timeout + batas ukuran streaming (media ke `.auth/tmp/`, kirim dari
path, wajib `cleanup()`). `ui` = button/list/poll/album/progress/react. Helper bersama:
`ctx.fmt` (num/bytes/dur/uptime), `ctx.premiumGate(send)`,
`ctx.isPremium()`/`ctx.isPremiumUser(u)`, `ctx.downloadMedia(opts)`,
`ctx.quotedMessage()`/`ctx.mediaOf(msg)`/`ctx.unwrapMessage(msg)`,
`ctx.registry.categories()` (kategori → commands untuk menu).

## Cek tanpa WhatsApp

```bash
bun run check              # syntax check semua file
bun run dry                # mock semua command+hook+antrean, tanpa WA/jaringan
./roccky-lite --dry-run    # sama, dari binary di folder bersih
./roccky-lite --version
```

## Aturan ringan

Dependensi: zapo-js + store-sqlite + driver `mongodb` (lazy,
hanya di-import bila `MONGODB_URI` diset). Tanpa sharp/undici/axios/
cheerio. Sticker pakai `Bun.Image` bawaan. Fitur berat lewat `fetch`
ke layanan luar. Detail di [PLAN.md](PLAN.md).

## Audio & voice note (v0.6.2)

Semua audio yang dikirim disiapkan `lib/media/audio.js`: kontainer di-sniff
dari magic bytes (content-type provider sering bohong — audio FB
berlabel `video/mp4`), mimetype selalu akurat, durasi diisi dari
metadata file/provider. Voice note wajib OGG/Opus di WhatsApp, jadi
VN dari MP3/M4A (`.ttvn`, `.fbvn`, `.vn`, `.tovn` termasuk reply
video) dikonversi; audio biasa MP3/M4A/OGG tidak dikonversi.
Konversi memakai ffmpeg statis yang diunduh **sekali** saat pertama
dibutuhkan ke `.auth/bin/` (x64 28,9 MB / arm64 25,1 MB, SHA256
terpin+terverifikasi; binary hasil ~79/50 MB di disk), `-threads 1`,
hasil di-cache per hash file (`.auth/tmp/vn-cache`, cap 50 MB).
MP3 3 menit → Opus 32k mono ±3,5 dtk 1 core (estimasi ±10 dtk di
35% CPU panel); VN pertama menambah waktu unduh ffmpeg. Gagal
konversi → audio biasa + catatan, tidak pernah VN rusak.
Env: `FFMPEG_PATH` (binary sendiri), `LITE_FFMPEG=off` (tanpa unduh).

## Events (v0.5.0)

Adaptasi pola RTXZY-MD/roccky_bot, ditulis ulang ringan (`lib/events/events.js`,
scheduler expiry satu timer tanpa polling):

- **Anticall** (default **ON**): panggilan masuk → peringatan teks
  (maks 1x/10 mnt per penelepon) lalu blokir otomatis. Owner & user
  premium bebas. zapo-js tidak punya API rejectCall, jadi panggilan
  tidak bisa ditolak di level signaling — blokir yang menghentikannya.
  Atur: `.anticall on/off` (owner), buka blokir: `.unblock 628xxx`.
  Catatan: doc settings lama yang sudah tersimpan dengan
  `anticall:false` tetap OFF sampai `.anticall on`.
- **Welcome/goodbye** per grup (default OFF): `.welcome on/off`,
  `.goodbye on/off`, template custom `.welcome set Halo @user di
  @group, anggota ke-@count!` (placeholder `@user @group @count
  @desc`). Join banyak orang = satu pesan batch. Bot baru masuk grup
  = pesan perkenalan otomatis.
- **Notifikasi grup** (default OFF): `.groupevent on` → promote/demote/
  ganti nama/deskripsi diumumkan.
- **Premium**: `.addprem @tag/628xxx 7d|30d|1y|permanent` (owner,
  stacking), `.delprem`, `.listprem`, `.cekprem`, `.buyprem` (info +
  wa.me owner, pembayaran manual; teks harga via settings `premInfo`).
  Expiry otomatis: pengingat H-1, lalu premium dicabut + notifikasi
  user & owner.
- **Sewa grup**: `.sewa add 30d` (owner, di grup; stacking),
  `.sewa del`, `.sewa cek`. Pengingat H-1 di grup; saat habis bot
  pamit lalu keluar grup otomatis.
- **Limit harian** reset lazy saat touch pertama di hari baru
  (Asia/Pontianak), tanpa timer tengah malam; premium tidak direset.
