# Arsitektur roccky-lite (v0.12.0)

Bot WhatsApp ringan (Bun + zapo-js): 458 command, plugin lazy per file,
media spool disk, database MongoDB + mirror SQLite. Dokumen ini peta
struktur + aturan dependensi + cara menambah fitur tanpa merusak kerapian.

## Pohon struktur

```
roccky-lite/
├── index.js                  boot saja: config -> db -> plugins -> dispatch -> connect
├── lib/
│   ├── core/                 fondasi murni (tidak import domain lain)
│   │   ├── config.js         config.json + env (menuImage, phone, owner, ...)
│   │   ├── dispatch.js       pesan masuk -> command/hook, rakit ctx
│   │   ├── plugins.js        loader rekursif lazy + hot-reload + registry kategori
│   │   ├── queue.js          antrean command terbatas (anti-delay)
│   │   ├── errors.js         pesan error ramah ke user
│   │   ├── format.js         format durasi/bytes/angka (ctx.fmt)
│   │   └── *-shared.js       helper bersama per grup plugin (user/maker/tools/ai/
│   │                         group-moderation/manage/learn) — di-import lazy oleh plugin
│   ├── net/
│   │   ├── transport.js      fetch aman: UA browser, cookie jar, cap, SSRF, spool
│   │   ├── apis.js           provider publik + circuit breaker + sendApiMedia
│   │   └── scrapers/         download/{index,social,youtube}.js, explore.js,
│   │                         maker.js, tools.js, ai.js, busuu.js, duolingo.js,
│   │                         amrender.js (klien GitHub Actions render AM),
│   │                         capcut.js (cloud render + allowlist host),
│   │                         chatgpt.js (cookie per-user, host-lock chatgpt.com),
│   │                         gptmail.js (temp mail OTP)
│   ├── data/                 db.js (Mongo primer + SQLite mirror), state.js (kv),
│   │                         session.js (cookie per-user AES-256-GCM, ctx.sessions),
│   │                         jobs.js (job render persisten, ctx.jobs)
│   ├── media/                interactive.js (button/list/card/album),
│   │                         audio.js (sniff + VN Opus), ffmpeg.js (binary statis +
│   │                         antrean konversi 1 job), ffmpeg-command.js
│   │                         (progress+limit/refund), photo-fit.js (mode foto render
│   │                         via ffmpeg), thumbnail.js,
│   │                         media-command-helpers.js
│   ├── events/events.js      anticall, welcome/goodbye, expiry premium/sewa
│   └── dev/                  dry-run.js (mock), check.js (syntax semua file)
├── plugins/                  SATU FILE PER FITUR, subfolder = kategori menu
│   ├── main/     menu, allmenu, profile, premium, ping, demo
│   ├── download/ tiktok, youtube, instagram, facebook, twitter, pinterest,
│   │             spotify, mediafire, gdrive, terabox, douyin, reddit, videy, socialdl
│   ├── explore/  lyric, loker, ytsearch, play, pinsearch, stickerly, ...
│   ├── maker/    brat, attp, ttp, qc, fake, reaction, tviral, amrender,
│   │             capcut, audiosticker, ...
│   ├── tools/    ocr, hd, removebg, ssweb, cuaca, kurs, translate, wiki, qr, ...
│   ├── stalker/  igstalk, ttstalk, ffstalk, robloxstalk, dcstalk, cekwa
│   ├── ai/       chat (alias gateway), image, mindgrasp, suno, nanobanana
│   ├── quiz/     quiz.js (18 kuis data-driven + clue/skip/jawab)
│   ├── group/    welcome, goodbye, antilink, tagall, groupinfo, groupevent
│   ├── admin/    kick, promote, warn, mute, hidetag, toggle, ...
│   ├── user/     afk, claim, daftar, leaderboard, limit, ...
│   ├── fun/      math, tebak
│   ├── media/    sticker, dl, vn, ptv, send (doc/audio/video/img)
│   └── owner/    stats, reload, db, anticall, broadcast, ban, sewa, ...
├── media/profile.jpg         fallback thumbnail menu (offline)
├── data/quiz/*.json          soal kuis (lazy-load)
├── test/                     fixture respons asli provider + tes parser
└── config.example.json       contoh config (menuImage bisa URL/path/kosong)
```

160 file plugin; startup memuat 0 file (hanya header `// commands:`
yang di-scan), file di-import saat command/hook pertamanya dipakai.

## Aturan dependensi (arah panah = boleh import)

- `index.js` -> semua lib (satu-satunya yang merakit).
- `lib/core` -> tidak import domain lain.
- `lib/net/scrapers` -> `net/transport`, `net/apis`, `core/errors`, `core/format`.
  Tidak pernah import plugins/data/media.
- `lib/data` -> core saja. `lib/media` -> core. `lib/events` -> data + core.
- `plugins/<kategori>/*.js` menerima semua lewat `ctx`
  (`ctx.db`, `ctx.net`, `ctx.ui`, `ctx.fmt`, `ctx.premiumGate`,
  `ctx.downloadMedia`, `ctx.registry`, ...). Import langsung hanya ke
  `../../lib/net/scrapers/*`, `../../lib/net/apis.js`, `../../lib/core/*-shared.js`
  seperlunya (file itu ikut paket binary). Plugin tidak import plugin lain.
- `lib/dev` boleh import apa pun (tidak jalan di produksi).

Mode binary (Pterodactyl): binary + `plugins/` + `lib/` + `media/` +
`data/` di sampingnya (tarball assets dari Release). Mode source
(Wispbyte): git pull + `bun install --production` + restart.

## Tambah plugin baru

1. Buat `plugins/<kategori>/<fitur>.js` (kategori baru = folder baru,
   otomatis muncul di menu/allmenu).
2. Header baris pertama wajib agar lazy:
   ```js
   // commands: halo, hai
   // description: sapa balik
   export default {
     commands: ['halo', 'hai'],
     async run(ctx) { await ctx.reply('halo!'); },
   };
   ```
   Hook pesan/grup: tambah `// hooks: message` atau `// hooks: group`
   dan method `onMessage(ctx)` / `onGroupEvent(ctx)`.
3. Hot-reload otomatis per file, tanpa restart. Cek: `bun run check`,
   `bun run dry`.

## Tambah scraper baru

Taruh di `lib/net/scrapers/<domain>.js`, pakai transport bersama
(`ctx.net` / helper di `net/apis.js`): timeout, cap ukuran, cookie jar
per alur, error ramah. Verifikasi ke provider ASLI dulu (request nyata,
simpan fixture tersanitasi di `test/fixtures/`) — jangan hanya mock,
itu penyebab v0.6.0 banyak error live. Provider mati/403: rantai
fallback + circuit breaker, pesan jujur ke user.

## Menu + thumbnail

`.menu` satu pesan interaktif: header thumbnail, info user/bot, tombol
Profile/Premium, list Cepat (All Menu, Owner, Ping) + Kategori dari
registry folder plugin. Thumbnail: env `MENU_IMAGE` > `menuImage`
config.json (URL/path lokal/kosong=header teks) > default URL di
config.example.json; gagal -> `media/profile.jpg` -> header teks.
Descriptor di-cache TTL 6 jam, gambar >512 KB di-resize sekali.
