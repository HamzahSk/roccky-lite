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
| download+explore | `plugins/download.js`, `plugins/explore.js`, `lib/scrapers-lite/{download,explore}.js` | 45 command: TikTok/IG/FB/X/YT/Spotify/Pinterest/dll + search/list |
| maker | `plugins/maker.js`, `lib/scrapers-lite/maker.js` | 59: attp/ttp/brat/fake-*/qc/reaction 30/tviral katalog |
| tools | `plugins/tools-extra.js`, `lib/scrapers-lite/tools.js` | 32: ocr/hd/removebg/ssweb/stalk/tourl/dll |
| ai | `plugins/ai.js`, `lib/scrapers-lite/ai.js` | 36: AI image, Mindgrasp 15 tool, suno, nanobanana, 13 alias gateway |
| quiz+user | `plugins/quiz.js`, `plugins/user.js`, `data/quiz/*.json` | 97: 18 kuis+clue/skip, afk/claim/daftar/allmenu/dll |
| admin+manage | `plugins/admin.js`, `plugins/manage.js` | 75: moderasi grup, broadcast, partner/channel |
| fondasi | `lib/interactive.js`, `lib/apis.js`, `plugins/media.js` | card/list/media VN-PTV-doc, API publik bersama |

Deploy wajib menyertakan `plugins/` + `lib/apis.js` + `lib/scrapers-lite/`
+ `data/quiz/` di samping binary (release workflow sudah begitu); mode
source Wispbyte otomatis via git.

## Belum / tidak bisa ringan (eksplisit, bukan diam-diam)

| Fitur | Alasan | Jalur offload |
|---|---|---|
| sound-effect 41, tovideo, toaudio, swm, ytcut, bratvid/bratvidhd | ffmpeg lokal | GitHub CI render / API eksternal |
| amrender, jjam | render Alight Motion GitHub CI + token | tetap di roccky_bot / CI terpisah |
| audiosticker, asticker | sharp+ffmpeg | CI / API |
| chatgpt, busuu, duolingo, capcut/ccrender, fbprivate | session cookie per user kompleks | port khusus per layanan bila diputuskan |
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
