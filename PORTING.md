# Porting roccky_bot → roccky-lite (v0.6.0)

Inventaris lengkap: [PORTING-INVENTORY.md](PORTING-INVENTORY.md) — 445 nama
command roccky_bot (142 file plugin), terklasifikasi FETCH 308 / APIKEY 13 /
HEAVY 52 / SESSION 6 / ADA 18 / SKIP 2 / OWNER-BAHAYA 46.

## Hasil v0.6.0

**386 command terdaftar** di lite (15 file plugin lazy, 0 termuat saat
startup). Semua 308 FETCH + 13 APIKEY (gateway, aktif bila owner set
`AI_GATEWAY_KEY`) terport, plus bonus `toimage`/`tovn` dari HEAVY yang
ternyata portabel, media `.vn/.ptv/.doc/.audio/.video/.img`, dan alias
hidden sumber. Pesan interaktif: card header thumbnail + tombol pilihan
format, list hasil search, progress edit, album; thumbnail gagal selalu
fallback teks, tidak menggagalkan fitur. Nol dependensi baru.

| Batch | File | Isi |
|---|---|---|
| download+explore | `plugins/download/*.js`, `plugins/explore/*.js`, `lib/net/scrapers/{download,explore}.js` | 45 command: TikTok/IG/FB/X/YT/Spotify/Pinterest/dll + search/list |
| maker | `plugins/maker/*.js`, `lib/net/scrapers/maker.js` | 59: attp/ttp/brat/fake-*/qc/reaction 30/tviral katalog |
| tools | `plugins/tools/*.js` + `plugins/stalker/*.js`, `lib/net/scrapers/tools.js` | 32: ocr/hd/removebg/ssweb/stalk/tourl/dll |
| ai | `plugins/ai/*.js`, `lib/net/scrapers/ai.js` | 36: AI image, Mindgrasp 15 tool, suno, nanobanana, 13 alias gateway |
| quiz+user | `plugins/quiz/quiz.js`, `plugins/user/*.js`, `data/quiz/*.json` | 97: 18 kuis+clue/skip, afk/claim/daftar/allmenu/dll |
| admin+manage | `plugins/admin.js`, `plugins/manage.js` | 75: moderasi grup, broadcast, partner/channel |
| fondasi | `lib/media/interactive.js`, `lib/net/apis.js`, `plugins/media/*.js` | card/list/media VN-PTV-doc, API publik bersama |

Deploy wajib menyertakan `plugins/` + `lib/` + `media/` + `data/`
+ `data/quiz/` di samping binary (release workflow sudah begitu); mode
source Wispbyte otomatis via git.

## Belum / tidak bisa ringan (eksplisit, bukan diam-diam)

| Fitur | Alasan | Jalur offload |
|---|---|---|
| amrender, jjam | terport v0.10.0 (GitHub CI + token) | — |
| fbprivate | source HTML login user + fallback pihak ketiga | skip (lihat sisa akhir v0.12.0); chatgpt terport v0.12.0 |
| 13 alias AI text-gen | butuh API key owner | set `AI_GATEWAY_KEY` (+URL/model) di env panel |
| antiporn enforcement | API key NSFW | set key layanan |
| antidelete penuh, cmdstic trigger, autosticker gambar tanpa caption | host belum dispatch pesan tanpa teks ke hook | perubahan dispatch index.js |
| YouTube bitrate/resolusi selain MP3/±720p | provider POST convert | port provider POST |
| loker login/filter pendidikan | session cookie | mode tamu sudah jalan |
| mlstalk | guest Moonton ditolak 3600 (rusak live) | — |
| fakexnxx | adult, sengaja skip | — |
| OWNER-BAHAYA 46 (backup/restore/updatesc/setconfig/restart/plugin mgmt) | berbahaya/tidak perlu di lite | kelola via panel/git |

## Catatan jujur

- Provider API publik (nexray/deline/faa/zenzxz/nekolabs, TikWM, y2-mate,
  Mindgrasp guest, uguu, waifu.pics, templateviral) bisa mati/berubah/
  menolak IP panel; semua error dijawab jujur, belum terverifikasi live
  dari Wispbyte.
- `features.hooksAllMessages` default ON sejak v0.6.0 (antitoxic/afk/
  jawab-reply butuh semua pesan); set `false` di config.json untuk jalur
  tercepat dengan enforcement moderasi terbatas.
- POST ke provider dibatasi allowlist host tetap di scraper; URL user
  tidak pernah di-POST.

## v0.6.1 — perbaikan provider + transport + menu interaktif (2026-12-28)

Audit live dari workspace (DNS-over-HTTPS + 1 request/endpoint):
`api.nexray.web.id`, `api.deline.web.id`, `api.zenzxz.my.id`,
`api.waifu.pics` **NXDOMAIN mati**; nexray pindah ke
`api.nexray.loc.cc` (path sama, downloader di `downloader/*`).
Remap terverifikasi live: lirik→LRCLIB, reaction→nekos.best,
spotify search/download + stalk + ssweb + hdvideo + suno→nexray,
attp/smeme/qc/brathd/fakedana→nexray maker, kurs→frankfurter.dev,
translate→gtx (MyMemory cadangan), upload catbox>qu.ax>uguu.
Tanpa pengganti terverifikasi (jawab jujur providerDown, tetap
terdaftar): bratgirl, fakeytcomment, fakecall, fakefbcomment,
fakettcomment, fakettprofile, fakewachannel, fakewagroup, dcstalk;
endpoint ada tapi upstream error saat audit: msg, wanted,
colorize, removewm, blurface, emojimix, ocr (429).

Akar masalah request (dibandingkan byte-per-byte vs roccky_bot):
UA default lite lama `roccky-lite/0.3` dikenali bot-check, tidak ada
POST/cookie-jar di transport, cap 512 KB + timeout 10 dtk memotong
respons sah. `lib/net/transport.js` sekarang: UA browser + Accept-Language id,
`postForm/postJson`, `session()` cookie jar per-alur (termasuk antar
redirect, tidak lintas origin), spool berheader, redirect 5x dengan
transisi method fetch-spec; default cap 2 MB / timeout 20 dtk.
TikWM: request identik roccky_bot/lite/curl semua 200 dari workspace
— 403 di panel adalah reputasi IP panel, ditutup rantai fallback
tikwm→no-www→snaptik→savetik→nexray. YouTube: token y2-mate berubah
bentuk; jalur utama sekarang real-y2mate hub→y2-mate→savefrom→nexray.
Circuit breaker per provider (gagal transport 3x → skip 5 menit) dan
error ke user selalu ramah (detail teknis hanya log).

Menu interaktif: `.menu`/`.help` kartu info user (status/limit/level)
+ info bot + tombol All Menu/Profile/Premium + list kategori
(tap → list command → tap → `.help <command>`); `.allmenu [kategori]`
tetap teks lengkap; gambar header opsional via config `menuImage`
atau env `MENU_IMAGE` (kosong = header teks, tanpa URL acak).

Risiko live tersisa: IP panel Wispbyte bisa tetap kena Cloudflare di
tikwm/FB/IG direct (fallback menutup), origin nexray kadang 502
sesaat, MediaFire media 403/hang dari workspace, Terabox anonim minta
captcha, GDrive publik belum ada contoh sukses, suno/nano-banana/
ssweb/igstalk/ffstalk bentuk sukses belum terverifikasi (upstream
timeout/429/405), nekolabs HF Space tidur (image-gen providerDown
jujur sampai bangun), Mindgrasp kuota guest per IP bersama.
Fixture respons asli tersanitasi: `test/fixtures/` (download 20,
explore-maker 3, tools-ai 12) + tes parser offline.

## v0.6.2 — audio/VN bisa diputar (sniff + konversi Opus)

Akar masalah (file asli provider di-sniff 2026-12-28): TikTok music,
YT MP3, Spotify = MP3 (ID3, ct `audio/mpeg`) tetapi jalur VN
mengirimnya `ptt=true` — VN WhatsApp wajib OGG/Opus, MP3 gagal
decode. Audio FB = kontainer MP4 (ftyp mp41, m4a DASH) dengan
content-type `video/mp4` yang diteruskan sebagai mimetype audio.
`.tovn` meneruskan mimetype asal (MP3 sebagai VN), seconds sering
kosong (ytmp3/play), waveform tidak pernah diisi.

Perbaikan terpusat di `sendMedia` (`lib/media/interactive.js`) +
`lib/media/audio.js`, menutup semua jalur (.vn/.audio/.dl, ttmp3/ttvn,
fbmp3/fbvn, doump3/douvn, ytmp3, spotify/spotplay, play, meloboom,
ttphoto music, suno, tovn): sniff magic bytes (mp3/m4a/ogg-opus/
ogg/wav/webm/flac/aac), mimetype akurat, seconds dari Xing/mvhd/
granule ogg/provider, VN non-Opus dikonversi OGG/Opus 32k mono
48 kHz + waveform RMS asli 64 nilai, audio webm/wav/flac/aac
dikonversi non-ptt, MP3/M4A/OGG biasa tanpa konversi. `.tovn` reply
video sekarang bisa (ekstrak track audio). Gagal konversi → audio
biasa/dokumen + catatan jujur.

Opsi konversi dievaluasi: (a) ffmpeg statis unduh sekali — dipilih;
(b) WASM (@ffmpeg/core ±31 MB, lambat+RAM besar; decoder AAC/M4A
WASM tidak andal) — ditolak; (c) API konversi nexray — endpoint
tidak ada (404 terverifikasi); (d) provider format OGG langsung —
tidak tersedia di provider yang dipakai. Sumber terpilih:
eugeneware/ffmpeg-static rilis berversi b6.0 (build johnvansickle),
asset .gz mentah (tanpa tar/xz di panel, gunzip via zlib):
x64 unduh 28.928.723 B sha256 17c1ae10…128f → binary 78.683.840 B;
arm64 unduh 25.131.803 B sha256 2b708b2d…ada1 → binary 50.015.760 B.
Checksum diverifikasi sebelum gunzip/chmod, ELF dicek, `-version`
dites. johnvansickle tar.xz 6.0.1 (41,2/19,0 MB) ditolak karena
butuh tar+xz yang belum tentu ada di egg; BtbN 65,5 MB lebih besar.
Konversi terukur workspace: MP3/M4A 3 menit → Opus 52x realtime
1 core (taskset, ±3,5 dtk; E2E prepare 1,4/1,2 dtk), estimasi
panel 35% CPU ±10 dtk, `-threads 1`, timeout 180 dtk, durasi maks
15 menit, cache hash isi cap 50 MB LRU (hit 4 ms), RSS proses
46–50 MB. Unduh pertama E2E (PATH tanpa ffmpeg): 17 dtk total
termasuk konversi dari workspace; di panel bisa lebih lama.

Risiko live: VN pertama di panel menunggu unduh ffmpeg ±29 MB
(progress download ada di jalur downloader; .vn/.tovn tanpa pesan
progress), disk naik ±79 MB (19→±98 MB dari 1 GB), CPU konversi
berebut 35% dengan bot (dibatasi 1 thread), putar VN hasil konversi
di HP belum terverifikasi live.

## v0.8.0 — ffmpeg pack lokal (2026-12-28)

Tahap 1 plan fitur sisa: kelompok ffmpeg yang dulu ditunda kini jalan
lokal memakai ffmpeg statis yang sudah ada sejak v0.6.2 (downloader
dipindah ke `lib/media/ffmpeg.js`, dipakai bersama `audio.js`).
**441 command** (386 + 55), 156 file plugin lazy.

Baru: sound-effect **41** (40 filter persis roccky_bot + `tupai`,
data-driven `plugins/tools/sound-effect.js`, hasil VN), `.tovideo/.tovid`
(sticker→MP4; audio+URL gambar / gambar+URL audio→video statis 720p;
audio saja→video waveform maks 5 mnt), `.toaudio/.tomp3`, `.swm`
premium (EXIF pack/publisher ditulis sendiri, tanpa re-encode bila
webp ≤1 MB), `.ytcut/.ytclip/.youtubecut` (potongan 1–60 dtk; video
penuh diunduh dulu via provider YouTube lite, dinyatakan jujur),
`.bratvid/.bratvidhd` (frame kata aqul-brat sama seperti `.brat`,
sticker WebP animasi 512; hd = premium render lokal q90, bukan API
upscale), `.audiosticker/.asticker/.stickeraudio/.stikaudio` (waveform
showwaves → sticker WebP animasi, maks 10 dtk pertama, tanpa sharp).

Ringan panel: antrean konversi global **1 berjalan + maks 4 menunggu**
(lebih = tolak jujur), `-threads 1`, timeout per job 120–180 dtk,
cap input 16 MB / output 1–32 MB per fitur, cap durasi (audio 15 mnt,
waveform 5 mnt, sticker 10 dtk), spool file bukan Buffer, progress
edit + posisi antre, limit 1/job refund penuh bila gagal (owner bebas).

Verifikasi nyata workspace (ffmpeg sistem, bukan mock): 41/41 filter
render lolos di sampel stereo + mono Opus VN; E2E plugin asli bass
185 ms, toaudio 106 ms, asticker WebP ANIM 179 KB 378 ms, swm EXIF
terbaca; bratvid 30 kata WebP ±5 KB; check 192/192, dry-run 108 mock
441 command RSS 77 MB, fixture 24 pass. Belum terverifikasi live:
CPU panel 35% untuk job video panjang (estimasi 3–7x lebih lambat
dari workspace), `libwebp_anim/showwaves/tpad` di build statis panel,
endpoint frame brat dari IP panel, metadata pack `.swm` tampil di HP,
sticker animasi waveform diterima WA.

Sisa plan: fondasi session terenkripsi + Busuu → Duolingo, AM render
GitHub CI, CapCut, ChatGPT + sisa kecil.

## v0.9.0 — session terenkripsi + Busuu + Duolingo (2026-12-28)

Tahap 2 plan fitur sisa. **444 command** (441 + busuu, duolingo, duo),
158 file plugin lazy. Fondasi `lib/data/session.js`: session cookie
per-user AES-256-GCM + HKDF dari `sessionSecret` (env `SESSION_SECRET`
/ config.json, min. 32 karakter; kosong = fitur login menolak jujur,
bot tetap jalan), AAD service+userId, simpan di kv SQLite lokal
(sengaja tidak dimirror ke Mongo), tanpa fallback plaintext, ganti
secret = login ulang. `ctx.sessions` + `lib/core/learn-shared.js`
(limit charge/refund, guard chat pribadi, satu sesi belajar aktif per
user+service, timeout malas).

`.busuu` (explore): login cookie pribadi, dashboard/kursus/progress
interaktif, learn soal satu-satu tombol/list/ketik, jawaban dinilai +
disubmit ke Busuu (progress naik), media soal (audio VN terpisah,
gambar header card, video transcode H.264 ≤720p antrean ffmpeg),
logout. Host-lock `api.busuu.com`, cap 4 MiB.

`.duolingo`/`.duo` (tools), bentuk terbaru roccky_bot `9f7e908`:
login cookie atau email/username+password pribadi (password tidak
disimpan), dashboard 15 field, kursus belajar (akun tidak diubah),
learn/auto default lesson path aktif `pathSectioned`
(LESSON/LEVEL_REVIEW/LEXEME_PRACTICE/UNIT_REVIEW; story/chest/dll
jujur ke app; GLOBAL_PRACTICE hanya latihan eksplisit), submit
marking/pathLevelSpecifics atau sesi utuh `heartsLeft:0`
`enableBonusPoints:false`, XP dari `xpGain` + verifikasi ulang node/
totalXp, match/extendedMatch/characterMatch, auto payload→AI gateway
(`AI_GATEWAY_KEY`), delay 3–7 dtk, listening tanpa transkrip di-skip,
cancel sebelum submit, leaderboard/stories jujur + refund. Cap
request path 16 MiB bounded (bug "respons terlalu besar"), lain
2 MiB; host-lock duolingo.com (+ android Bearer-only).

Verifikasi offline mock (tanpa login/submit asli): session 6 tes,
busuu 17, duolingo 23, fixture lama 24, dry-run dispatch nyata
(status/help/login-grup ditolak tanpa echo rahasia). Belum
terverifikasi live: penerimaan cookie/login password dari IP panel,
payload terkini kedua layanan, render tombol/list di HP, JWT header
login password Duolingo (transport lite hanya menangkap body/jar —
gagal = jujur diarahkan login cookie).

Sisa plan: CapCut, ChatGPT + sisa kecil.

## v0.10.0 — AM render GitHub CI (2026-12-28)

Tahap 3: `.amrender`/`.jjam` adaptasi roccky_bot, render 100% di
GitHub Actions `rockyyrec/rockybot-tools` (workflow salinan di
`docs/amrender.yml` untuk overwrite repo render; antrean CI berbagi
dengan roccky_bot). Metadata preset lengkap via workflow inspect
(cache per URL), kumpul media per slot (langsung/album berurutan,
quote + add; quote album lama jujur tidak bisa di lite), audio
pengganti, mode foto crop/fit/blur/normal via ffmpeg lite (bukan
sharp), tier free 480p / premium s.d. maxRes / owner +60fps,
antrean prioritas global, progress satu pesan edit, limit 1
refund penuh, job persisten SQLite + recovery lintas restart
(run GitHub yang sama dilanjutkan), `.jobs` menampilkan job render,
`.tviral` AM mengarahkan ke `.jjam <link preset>` (link tidak
publik dari katalog). Klien GitHub tanpa dependensi baru: artifact
di-spool ke disk, zip diekstrak streaming parser sendiri + zlib.
Token env `GITHUB_TOKEN` (alternatif config `githubToken`); belum
diset = menolak jujur. Verifikasi offline mock: 10 tes
(client dispatch/poll/artifact, zip traversal, alur free, antrean
prioritas, recovery, cancel/refund, token kosong). Belum
terverifikasi live: dispatch/poll/artifact asli dari IP panel,
upload media ke host publik, render tombol/list/progress di HP.

## v0.11.0 — CapCut cloud + perbaikan sticker audio (2026-12-28)

Tahap 4: `.capcut`/`.ccrender`/`.cc` adaptasi roccky_bot bentuk
terbaru (allowlist `23cdbc1`). Search/detail/download/stalk template
gratis anonim untuk semua user (limit 1, detail gratis, refund
gagal); render + login premium-only (owner/partner boleh, free
diarahkan `.buyprem`). Akun per-user: auto-create temp mail GPTMail
+ OTP (recreate maks 1/jam/user, cooldown bertahan logout) atau
login cookie sendiri chat pribadi; session terenkripsi fondasi
v0.9.0 (`SESSION_SECRET` wajib), kredensial tidak ditampilkan/di-log,
email hanya tersamar. Render cloud CapCut: kartu metadata, template
Pro ditolak sebelum kumpul foto, sesi foto per slot (langsung/album
berurutan, quote + add, quote album lama jujur tidak bisa di lite),
mode crop/fit/blur/normal via photo-fit, antrean prioritas
partner>premium (owner bypass), progress satu pesan edit, limit
3/render refund gagal/batal/kedaluwarsa, foto slot cap 2 MiB
(kompresi Bun.Image), job persisten + recovery lintas restart
(task yang sama dilanjutkan; foto lokal belum ter-upload batal +
refund), hasil MP4 di-spool disk. Allowlist host upload
ByteDance/TOS persis sumber termasuk `tosv.com`,
`bytedanceapi.com`, `byteplusapi.com`; lookalike ditolak dan error
menyebut hostname agar laporan user cukup untuk fix. `.tviral`
CapCut: title-match kuat (skor judul >=75) non-Pro masuk tombol
sesi render `.capcut` (gate premium/limit/antrean tetap), selain
itu fallback preview/search/editor jujur. Foto sesi di-upload
sementara ke uploader publik untuk recovery (dinyatakan di usage).

Perbaikan `.audiosticker`/`.asticker` (error live di panel),
referensi BOTCAHX/RTXZY-MD `plugins/sticker-sa.js`: pola lama
fps15/q60/`libwebp_anim` format rgba terlalu berat untuk panel dan
tidak membawa audio asli/`isAnimated`. Sekarang percobaan
fps10/q50 -> fps8/q35 -> fps6/q25, `showwaves` mono 48kHz +
`format=yuva420p`, encoder `libwebp` loop 0, timeout 60 dtk per
percobaan, hasil wajib animasi 512x512 <=1 MiB; track audio Opus
64k mono 48kHz maks 10 dtk ditempel sebagai unknown field 26
stickerMessage pola RTXZY (`isAnimated` eksplisit). Animasi gagal =
fallback waveform statis `showwavespic` -> WebP 512 + catatan;
embed audio gagal = sticker visual saja + catatan. Verifikasi
ffmpeg nyata workspace: MP3 panjang + VN Opus mono, WebP animasi
<=1 MiB, Opus + fallback statis valid. Belum terverifikasi live:
encoder/filter build ffmpeg statis panel, penerimaan unknown
field sticker audio oleh WhatsApp/zapo di HP, CPU panel.

Verifikasi offline CapCut mock (tanpa akun/render asli): 21 tes
baru (search/detail/download gate Pro/stalk/cookie/register-login
XOR+captcha/GPTMail OTP/render upload TOS->poll->spool/host baru
ditolak menyebut nama/resume task/gate premium/render MP4/
refund/cancel/antrean/recovery/login temp-mail+cooldown/tviral
match/payload sticker audio), dry-run free search -> gate.
Belum terverifikasi live: render CapCut sukses (belum pernah
terkonfirmasi bahkan di roccky_bot), host upload per sesi/region
bisa berubah lagi, domain temp-mail bisa diblokir CapCut, IP panel
bisa kena captcha/429, tombol/progress/MP4 di HP.

Sisa plan: ChatGPT + sisa kecil.

## v0.12.0 — ChatGPT + sisa kecil, plan selesai (2026-12-28)

Tahap 5 (terakhir plan): `.chatgpt`/`.gpt` adaptasi scraper v2
roccky_bot. Login cookie per-user chat pribadi saja (cookie string /
JSON Cookie-Editor / file Netscape, domain asing + kedaluwarsa
dibuang, diverifikasi sebelum simpan), session terenkripsi fondasi
v0.9.0, konteks percakapan nyambung per user (auto-reset 6 jam
idle, rotasi Set-Cookie disimpan), chat/gambar/edit (quote
gambar/file = lampiran), model list interaktif, reset/akun/logout,
mode chatbot per chat (grup mention/quote bot). Limit 1/chat
refund penuh gagal, satu permintaan aktif per user. Host-lock
chatgpt.com (+ host blob/CDN OpenAI untuk file), cap bounded
JSON 2 MiB / SSE 4 MiB / file 16 MiB. Error jujur terpisah:
401 cookie kedaluwarsa = sesi dihapus; 403 Cloudflare/WAF = sesi
tidak dihapus; 429 rate limit. Cookie tidak pernah di-log/diecho.

Sisa kecil yang masuk: `setpp/setname/setbio` owner via
`client.profile` zapo (setProfilePicture/setPushName/setStatus),
`setcover` owner = cover menu lokal (`.auth/cover.jpg`, prioritas
di atas config menuImage, `off` mematikan), `statistic` owner
(angka nyata lite, tanpa counter karangan), alias `left` =
toggle goodbye (bukan leaveGroup), `chatbot on/off` opt-in per
chat default OFF (grup admin/owner, private owner; premium/owner
saja, gateway wajib, cooldown + in-flight bounded, limit
1/jawaban refund gagal).

Total akhir **458 command**, plugin lazy per file, nol dependensi
baru. Verifikasi offline mock: check 217/217, tes chatgpt +
small-items baru, dry-run registry 458. Belum terverifikasi live:
login/chat ChatGPT asli dari IP panel (Cloudflare bisa memblokir),
setpp/setname/setbio di WhatsApp asli, cover tampil di menu HP,
chatbot grup nyata. Restart bot di tengah chat ChatGPT =
permintaan hilang, limit tidak terefund (tanpa job-recovery).

### Sisa akhir: sengaja skip + alasan

| Fitur | Alasan skip |
|---|---|
| OWNER-BAHAYA 46 (backup/restore/updatesc/setconfig/restart/plugin mgmt/eval/shell) | berbahaya/tidak perlu di lite; kelola via panel/git |
| mlstalk | guest Moonton ditolak 3600 (rusak live); riset emulator dibatalkan user |
| fakexnxx / adult | konten dewasa, sengaja skip |
| .daftar form native | aiRich mini-app terbukti tidak connect; form native belum render; form teks lite tetap jalan |
| slowmode, typingpresence | enforcement delay/presence per pesan di jalur dispatch, bertentangan tujuan no-delay |
| +prefix/-prefix | multi-prefix mengubah parsing dispatch + konsistensi tombol; prefix via env/config panel |
| fbprivate | source HTML halaman FB login user (data akun) + fallback pihak ketiga; parser tak terverifikasi |
| autodownload | hook unduh semua link: berat panel + unduhan tak diminta eksplisit; command downloader sudah menutup |
| menumusic | pesan audio kedua tiap menu, merusak menu satu pesan yang dikonfirmasi user |
| 13 alias AI text-gen, antiporn | bukan skip kode: aktif bila owner set `AI_GATEWAY_KEY` / key NSFW |
| antidelete penuh, cmdstic, autosticker tanpa caption | host belum dispatch pesan tanpa teks ke hook |
| loker login/filter pendidikan | session cookie; mode tamu sudah jalan |
| YouTube bitrate/resolusi selain MP3/±720p | provider POST convert belum diport |
