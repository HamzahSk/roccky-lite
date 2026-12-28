# Inventaris Porting roccky_bot → roccky-lite

Sumber: `~/workspace/projects/roccky_bot/plugins/**` (142 file) + `lib/scrapers/*` (40 file). Target: `roccky-lite` (Bun + zapo-js, 37 command: ping, menu, buttons, list, progress, help, album, poll, profile, cekprem, buyprem, antilink, welcome, goodbye, groupevent, sewa, groupinfo, tagall, dl, sticker, math, tebak, jawab, stats, reload, db, anticall, unblock, addprem, delprem, listprem, cuaca, kurs, tr, wiki, qr, sholat).

**Metode hitung:** setiap nama di `command: [...]` handler dihitung 1 (alias yang tampil di menu ikut; `hidden:` tidak dihitung, dicantumkan di tabel file). Reaction dinamis (30, dari `REACTION_TEXTS`) dan quiz clue/skip (36) ikut. Total **445 nama command**. Klasifikasi per nama, mewarisi kelas file kecuali override yang dicatat.

**Kelas:** [ADA] sudah ada padanannya di lite · [FETCH] portabel via fetch/scraper ringan/API publik tanpa dep berat (termasuk WA-native & DB lokal) · [APIKEY] butuh API key owner · [HEAVY] butuh ffmpeg/canvas/render lokal · [SESSION] butuh login cookie/session kompleks · [OWNER-BAHAYA] jangan diport · [SKIP] adult/rusak.

## Ringkasan per kategori

| Kategori | File | Total command | FETCH | APIKEY | HEAVY | SESSION | ADA | SKIP | OWNER-BAHAYA |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| (root) | 2 | 58 | 56 | 0 | 0 | 0 | 2 | 0 | 0 |
| admin-tools | 5 | 39 | 35 | 0 | 0 | 0 | 4 | 0 | 0 |
| ai | 7 | 36 | 22 | 13 | 0 | 1 | 0 | 0 | 0 |
| download | 14 | 29 | 27 | 0 | 1 | 1 | 0 | 0 | 0 |
| explore | 14 | 20 | 19 | 0 | 0 | 1 | 0 | 0 | 0 |
| group | 14 | 11 | 10 | 0 | 0 | 0 | 1 | 0 | 0 |
| maker | 32 | 68 | 58 | 0 | 6 | 2 | 1 | 1 | 0 |
| other | 6 | 15 | 13 | 0 | 0 | 0 | 2 | 0 | 0 |
| owner | 9 | 71 | 19 | 0 | 0 | 0 | 6 | 0 | 46 |
| partner | 5 | 11 | 11 | 0 | 0 | 0 | 0 | 0 | 0 |
| tools | 25 | 77 | 30 | 0 | 45 | 1 | 0 | 1 | 0 |
| user-info | 9 | 10 | 8 | 0 | 0 | 0 | 2 | 0 | 0 |
| **Total** | **142** | **445** | **308** | **13** | **52** | **6** | **18** | **2** | **46** |

Catatan angka: FETCH besar karena alias/fungsi sekeluarga dihitung per nama (sound-effect 41 masuk HEAVY, reaction 30, quiz 54, moderation 17, manage-bot 43 masuk OWNER-BAHAYA). Handler unik jauh lebih sedikit (~180 blok handler).

## Command FETCH per kategori (siap porting)

- **(root)** (56): brainout, caklontong, heroff, heroml, jkt48, drakor, riddle, whatanimal, whatchemistry, whatcountry, whatfilm, whatflag, whatfood, whatlyric, whatpicture, whatprofession, whatword, whoami, cluebrain, cluecak, clueff, clueml, cluejkt, cluedrakor, clueriddle, clueanimal, cluechemistry, cluecountry, cluefilm, clueflag, cluefood, cluelyric, cluepicture, clueprofession, clueword, cluewho, skipbrain, skipcak, skipff, skipml, skipjkt, skipdrakor, skipriddle, skipanimal, skipchemistry, skipcountry, skipfilm, skipflag, skipfood, skiplyric, skippicture, skipprofession, skipword, skipwho, command, allmenu
- **admin-tools** (35): mute, unmute, closegc, opengc, delete, setgcdesc, setgcname, setgcpp, setleft, setwelcome, upgcsw, +warn, -warn, add, kick, promote, demote, sider, everyone, hidetag, totag, adminonly, antibot, antidelete, antiporn, antigroupstatus, antirejoin, antispam, antitagall, antitagstatus, antitoxic, antiwalink, autosticker, labelupdate, sholatreminder
- **ai** (22): animagine, cartoony, dreamshaper, newreality, mindgrasp, ringkas, catatan, flashcard, quizmaker, parafrase, grammar, plagiat, pr, math, soal, latihan, esai, tesis, akademik, transkripyt, suno, nanobanana
- **download** (27): douyin, doump3, douvn, facebook, fbmp3, fbvn, gdrive, instagram, mediafire, pin, socialdl, reddit, spotify, terabox, tiktok, tikwm, ttmp3, ttvn, twitter, videy, ytmp3, ytmp4, ytinfo, ytplaylist, ytmulti, ytformats, ytstatus
- **explore** (19): lyric, meloboom, loker, pinimg, pinvid, pingif, pinstalk, pinboard, pinmirip, spotplay, spotsearch, stickerpack, stickerly, ttphoto, wallcraft, play, ytsearch, playvideo, ptv
- **group** (10): couple, getgcsw, getpp, gclink, joinreq, accjoin, rejjoin, rvo, revokelink, totalchat
- **maker** (58): attp, ttp, balogo, brathd, bratanime, bratgirl, brat, carbonify, fakecall, fakedana, fakefbcomment, fakeff, fakeml, fakestory, fakethreads, fakettcomment, fakettprofile, fakewachannel, fakewagroup, fakeytcomment, iqc, msg, qc, kiss, cry, wave, poke, waifu, neko, shinobu, megumin, bully, cuddle, hug, awoo, kicked, pat, smug, bonk, yeet, blush, smile, highfive, handhold, nom, bite, glomp, slap, kill, happy, wink, dance, cringe, smeme, tviral, text2qr, wanted, wasted
- **other** (13): commands, credits, script, thanksto, listbanned, listtoxic, owner, premium, rental, disk, ram, server, run
- **owner** (19): broadcast, broadcastgc, broadcastgcsw, jobs, setlimit, addlimit, dellimit, setchname, setchdesc, setchpp, setpremprice, setprempayment, +partner, -partner, -user, ban, block, unban, upsw
- **partner** (11): groups, +limit, -limit, +premium, -premium, +cmdstic, -cmdstic, playch, playvidch, ptvch, upch
- **tools** (30): blurface, cekstatus, cekwa, ocr, colorize, emojito, emojimix, hd, imagetools, imgedit, gallery, pinterestimg, redditimg, twitterimg, ytthumb, inviteinfo, morse, dmorse, channelid, removebg, removewm, qr2text, ssweb, sfileupl, dcstalk, ffstalk, igstalk, robloxstalk, ttstalk, tourl
- **user-info** (8): afk, chargeenergy, claim, daftar, limit, leaderboard, transferlimit, wame

## HEAVY / SESSION / APIKEY / SKIP / OWNER-BAHAYA

### HEAVY (52)

- **sound-effect (41)**: bass, blown, chipmunk, deep, earrape, fast, fat, nightcore, reverse, robot, slow, smooth, vibrato, echo, tremolo, cave, haunted, underwater, cursed, dizzy, demonic, alien, ghost, glitch, vintage, telephone, 8d, drunk, helium, muted, underworld, squirrel, boostbass, boosttreble, whisper, darthvader, chipdemon, megaphone, immersive, reverb — semua ffmpeg filter audio
- `ytcut` (download) — ffmpeg potong video
- `amrender` (maker) — render GitHub CI + token
- `jjam` (maker) — render GitHub CI + token
- `audiosticker` (maker) — sharp+ffmpeg lokal
- `asticker` (maker) — sharp+ffmpeg lokal
- `bratvidhd` (maker) — ffmpeg sticker video
- `bratvid` (maker) — ffmpeg sticker video
- `toimage` (tools) — ffmpeg konversi webp
- `tovideo` (tools) — ffmpeg konversi webp
- `swm` (tools) — ffmpeg watermark sticker
- `toaudio` (tools) — ffmpeg ekstrak audio
- `tovn` (tools) — ffmpeg ekstrak audio

### SESSION (6)

- `chatgpt` (ai) — cookie ChatGPT per user
- `fbprivate` (download) — source halaman login user
- `busuu` (explore) — cookie Busuu per user
- `capcut` (maker) — session CapCut cloud
- `ccrender` (maker) — session CapCut cloud
- `duolingo` (tools) — cookie Duolingo per user

### APIKEY (13)

- `ai` (ai) — AI gateway apiKey owner
- `claude` (ai) — AI gateway apiKey owner
- `copilot` (ai) — AI gateway apiKey owner
- `deepsearch` (ai) — AI gateway apiKey owner
- `deepseek` (ai) — AI gateway apiKey owner
- `dgaf` (ai) — AI gateway apiKey owner
- `dolphin` (ai) — AI gateway apiKey owner
- `dreamanalyze` (ai) — AI gateway apiKey owner
- `gita` (ai) — AI gateway apiKey owner
- `glm` (ai) — AI gateway apiKey owner
- `hammer` (ai) — AI gateway apiKey owner
- `nexray` (ai) — AI gateway apiKey owner
- `perplexity` (ai) — AI gateway apiKey owner

### SKIP (2)

- `fakexnxx` (maker) — konten adult
- `mlstalk` (tools) — guest Moonton ditolak (3600)

### OWNER-BAHAYA (46)

- `afknotifier` (owner) — backup/restore/update/plugin/setting bot
- `autodownload` (owner) — backup/restore/update/plugin/setting bot
- `backup` (owner) — backup/restore/update/plugin/setting bot
- `backupsc` (owner) — backup/restore/update/plugin/setting bot
- `chatbot` (owner) — backup/restore/update/plugin/setting bot
- `commandsuggestion` (owner) — backup/restore/update/plugin/setting bot
- `disable` (owner) — backup/restore/update/plugin/setting bot
- `enable` (owner) — backup/restore/update/plugin/setting bot
- `gconly` (owner) — backup/restore/update/plugin/setting bot
- `menumusic` (owner) — backup/restore/update/plugin/setting bot
- `noprefix` (owner) — backup/restore/update/plugin/setting bot
- `notifier` (owner) — backup/restore/update/plugin/setting bot
- `public` (owner) — backup/restore/update/plugin/setting bot
- `reactstatus` (owner) — backup/restore/update/plugin/setting bot
- `readmessage` (owner) — backup/restore/update/plugin/setting bot
- `resetlimit` (owner) — backup/restore/update/plugin/setting bot
- `restart` (owner) — backup/restore/update/plugin/setting bot
- `restore` (owner) — backup/restore/update/plugin/setting bot
- `securelabel` (owner) — backup/restore/update/plugin/setting bot
- `aisetting` (owner) — backup/restore/update/plugin/setting bot
- `resetconfig` (owner) — backup/restore/update/plugin/setting bot
- `setapitype` (owner) — backup/restore/update/plugin/setting bot
- `setbroadcastcd` (owner) — backup/restore/update/plugin/setting bot
- `setconfig` (owner) — backup/restore/update/plugin/setting bot
- `setendpoint` (owner) — backup/restore/update/plugin/setting bot
- `setinstruction` (owner) — backup/restore/update/plugin/setting bot
- `setmenu` (owner) — backup/restore/update/plugin/setting bot
- `setmenumusic` (owner) — backup/restore/update/plugin/setting bot
- `setmenumessage` (owner) — backup/restore/update/plugin/setting bot
- `setmodel` (owner) — backup/restore/update/plugin/setting bot
- `setname` (owner) — backup/restore/update/plugin/setting bot
- `setting` (owner) — backup/restore/update/plugin/setting bot
- `setbio` (owner) — backup/restore/update/plugin/setting bot
- `setpp` (owner) — backup/restore/update/plugin/setting bot
- `setcover` (owner) — backup/restore/update/plugin/setting bot
- `setchid` (owner) — backup/restore/update/plugin/setting bot
- `setreply` (owner) — backup/restore/update/plugin/setting bot
- `slowmode` (owner) — backup/restore/update/plugin/setting bot
- `self` (owner) — backup/restore/update/plugin/setting bot
- `typingpresence` (owner) — backup/restore/update/plugin/setting bot
- `updatesc` (owner) — backup/restore/update/plugin/setting bot
- `+prefix` (owner) — backup/restore/update/plugin/setting bot
- `-prefix` (owner) — backup/restore/update/plugin/setting bot
- `delplugin` (owner) — backup/restore/update/plugin/setting bot
- `getplugin` (owner) — backup/restore/update/plugin/setting bot
- `saveplugin` (owner) — backup/restore/update/plugin/setting bot

Non-command yang tidak masuk hitungan: `_chatbot` [APIKEY] (gateway owner, fallback freeai), `_anti-porn` [APIKEY] (apiUser/apiSecret layanan NSFW), `_auto-download`, `_afk-notifier`, `_anti-link`, `_anti-spam`, `_auto-sticker` [FETCH] engine event — lite sudah punya antilink/welcome/goodbye/groupevent sebagai fondasi.

## Detail per file

### (root)

| File | Command (+hidden) | Kelas | Deskripsi |
|---|---|---|---|
| `_quiz-registry.js` | brainout, caklontong, heroff, heroml, jkt48, drakor, riddle, whatanimal, whatchemistry, whatcountry, whatfilm, whatflag, whatfood, whatlyric, whatpicture, whatprofession, whatword, whoami, cluebrain, cluecak, clueff, clueml, cluejkt, cluedrakor, clueriddle, clueanimal, cluechemistry, cluecountry, cluefilm, clueflag, cluefood, cluelyric, cluepicture, clueprofession, clueword, cluewho, skipbrain, skipcak, skipff, skipml, skipjkt, skipdrakor, skipriddle, skipanimal, skipchemistry, skipcountry, skipfilm, skipflag, skipfood, skiplyric, skippicture, skipprofession, skipword, skipwho _(hidden: tebakff, tebakml, tekateki, tebakhewan, tebakkimia, tebaknegara, tebakfilm, tebakbendera, tebakmakanan, tebaklirik, tebakgambar, tebakprofesi, tebakkata, siapaaku)_ | FETCH | 18 kuis tebak (data JSON lokal) + clue/skip |
| `menu.js` | menu, command, help, allmenu | ADA, FETCH | menu/help bot |

### admin-tools

| File | Command (+hidden) | Kelas | Deskripsi |
|---|---|---|---|
| `admin-tools/activation.js` | mute, unmute | FETCH | mute/unmute grup |
| `admin-tools/manage-group.js` | closegc, opengc, delete, setgcdesc, setgcname, setgcpp, setleft, setwelcome, upgcsw _(hidden: del)_ | FETCH | atur grup (nama/desc/pp/welcome/status) |
| `admin-tools/manage-member.js` | +warn, -warn, add, kick, promote, demote, sider | FETCH | add/kick/promote/demote/warn/sider |
| `admin-tools/mentions.js` | everyone, hidetag, tagall, totag | ADA, FETCH | tag semua/hidetag |
| `admin-tools/moderation.js` | adminonly, antibot, antidelete, antiporn, antigroupstatus, antilink, antirejoin, antispam, antitagall, antitagstatus, antitoxic, antiwalink, autosticker, labelupdate, sholatreminder, left, welcome | ADA, FETCH | 17 toggle moderasi grup |

### ai

| File | Command (+hidden) | Kelas | Deskripsi |
|---|---|---|---|
| `ai/_chatbot.js` | — (non-command) | APIKEY | chatbot auto-reply (non-command) |
| `ai/chatgpt.js` | chatgpt _(hidden: gpt)_ | SESSION | ChatGPT via cookie user |
| `ai/image-generation.js` | animagine, cartoony, dreamshaper, newreality | FETCH | generate gambar AI (API publik) |
| `ai/mindgrasp.js` | mindgrasp, ringkas, catatan, flashcard, quizmaker, parafrase, grammar, plagiat, pr, math, soal, latihan, esai, tesis, akademik, transkripyt | FETCH | 15 tool belajar Mindgrasp guest |
| `ai/music-generation.js` | suno | FETCH | generate musik Suno (API publik) |
| `ai/nano-banana.js` | nanobanana | FETCH | edit gambar AI (API publik) |
| `ai/text-generation.js` | ai, claude, copilot, deepsearch, deepseek, dgaf, dolphin, dreamanalyze, gita, glm, hammer, nexray, perplexity | APIKEY | chat AI via gateway owner |

### download

| File | Command (+hidden) | Kelas | Deskripsi |
|---|---|---|---|
| `download/_auto-download.js` | — (non-command) | FETCH | auto-download link di chat (non-command) |
| `download/douyin.js` | douyin, doump3, douvn | FETCH | download Douyin |
| `download/facebook.js` | facebook, fbmp3, fbvn, fbprivate _(hidden: fb)_ | FETCH, SESSION | download Facebook (+privat via source) |
| `download/google-drive.js` | gdrive | FETCH | download Google Drive |
| `download/instagram.js` | instagram _(hidden: ig)_ | FETCH | download Instagram |
| `download/mediafire.js` | mediafire _(hidden: mf)_ | FETCH | download MediaFire |
| `download/pin.js` | pin | FETCH | download pin Pinterest |
| `download/social.js` | socialdl, reddit _(hidden: alldl, socialdownload, redditdl, reddl)_ | FETCH | downloader universal + Reddit |
| `download/spotify.js` | spotify | FETCH | download Spotify |
| `download/terabox.js` | terabox _(hidden: tb)_ | FETCH | download Terabox |
| `download/tiktok.js` | tiktok, tikwm, ttmp3, ttvn _(hidden: tt, ttmp4, ttwm)_ | FETCH | download TikTok no-WM/WM/mp3/vn |
| `download/twitter.js` | twitter _(hidden: tw)_ | FETCH | download Twitter/X |
| `download/videy.js` | videy | FETCH | download Videy |
| `download/youtube-audio.js` | ytmp3, ytmp4, ytinfo, ytplaylist, ytmulti, ytcut, ytformats, ytstatus _(hidden: yta, ytaudio, ytv, ytvideo, ytmp4dl, ytdl, ytmetadata, youtubeinfo, ytpl, playlistdl, ytplaylistdl, ytmulti-dl, youtubemulti, ytclip, youtubecut, ytformat, youtubeformats, ytdownloaderstatus)_ | FETCH, HEAVY | YT mp3/mp4/info/playlist/multi/cut/format/status |

### explore

| File | Command (+hidden) | Kelas | Deskripsi |
|---|---|---|---|
| `explore/busuu.js` | busuu | SESSION | belajar Busuu interaktif (cookie) |
| `explore/lyric.js` | lyric _(hidden: lirik)_ | FETCH | lirik lagu |
| `explore/meloboom.js` | meloboom | FETCH | cari/download lagu Meloboom |
| `explore/pintarnya.js` | loker _(hidden: pintarnya)_ | FETCH | cari loker Pintarnya |
| `explore/pinterest.js` | pinimg, pinvid, pingif, pinstalk, pinboard, pinmirip _(hidden: pins)_ | FETCH | cari/stalk/board Pinterest |
| `explore/spotify-play.js` | spotplay | FETCH | putar lagu Spotify |
| `explore/spotify-search.js` | spotsearch | FETCH | cari Spotify |
| `explore/sticker-pack.js` | stickerpack _(hidden: skpack)_ | FETCH | sticker pack GetStickerPack |
| `explore/stickerly.js` | stickerly | FETCH | sticker Sticker.ly |
| `explore/tiktok-photo.js` | ttphoto | FETCH | foto TikTok |
| `explore/wallcraft.js` | wallcraft | FETCH | wallpaper WallCraft |
| `explore/youtube-audio.js` | play _(hidden: ytplay)_ | FETCH | play audio YouTube |
| `explore/youtube-search.js` | ytsearch _(hidden: yts, ytsa, ytsv)_ | FETCH | cari YouTube |
| `explore/youtube-video.js` | playvideo, ptv | FETCH | play video YouTube |

### group

| File | Command (+hidden) | Kelas | Deskripsi |
|---|---|---|---|
| `group/_afk-notifier.js` | — (non-command) | FETCH | notif AFK (non-command) |
| `group/_anti-link.js` | — (non-command) | FETCH | anti-link engine (non-command) |
| `group/_anti-porn.js` | — (non-command) | FETCH | anti-porn engine API eksternal (non-command) |
| `group/_anti-spam.js` | — (non-command) | FETCH | anti-spam engine (non-command) |
| `group/_auto-sticker.js` | — (non-command) | FETCH | auto-sticker engine (non-command) |
| `group/couple.js` | couple _(hidden: cp)_ | FETCH | random couple grup |
| `group/getgcsw.js` | getgcsw | FETCH | ambil status grup |
| `group/getpp.js` | getpp | FETCH | foto profil user/grup |
| `group/group-info.js` | gcinfo _(hidden: idgc)_ | ADA | info grup |
| `group/group-link.js` | gclink | FETCH | link grup |
| `group/joinreq.js` | joinreq, accjoin, rejjoin _(hidden: pendingjoin, approvejoin, rejectjoin)_ | FETCH | request join grup |
| `group/read-once.js` | rvo | FETCH | buka view-once |
| `group/revokelink.js` | revokelink _(hidden: revoke)_ | FETCH | reset link grup |
| `group/total-chat.js` | totalchat | FETCH | statistik chat grup |

### maker

| File | Command (+hidden) | Kelas | Deskripsi |
|---|---|---|---|
| `maker/amrender.js` | amrender, jjam | HEAVY | render Alight Motion via GitHub CI |
| `maker/attp.js` | attp, ttp | FETCH | sticker teks animasi |
| `maker/audio-sticker.js` | audiosticker, asticker _(hidden: stickeraudio, stikaudio)_ | HEAVY | sticker dari audio |
| `maker/balogo.js` | balogo | FETCH | logo Blue Archive |
| `maker/brat-hd.js` | brathd, bratvidhd | FETCH, HEAVY | brat HD |
| `maker/brat-variant.js` | bratanime, bratgirl | FETCH | brat anime/girl |
| `maker/brat.js` | brat, bratvid | FETCH, HEAVY | sticker brat |
| `maker/capcut.js` | capcut, ccrender _(hidden: cc)_ | SESSION | render template CapCut cloud |
| `maker/carbonify.js` | carbonify | FETCH | screenshot kode Carbon |
| `maker/fake-call.js` | fakecall | FETCH | fake tampilan call |
| `maker/fake-dana.js` | fakedana | FETCH | fake bukti DANA |
| `maker/fake-fbcomment.js` | fakefbcomment | FETCH | fake komentar FB |
| `maker/fake-ff.js` | fakeff | FETCH | fake profil FF |
| `maker/fake-ml.js` | fakeml | FETCH | fake profil ML |
| `maker/fake-story.js` | fakestory | FETCH | fake story |
| `maker/fake-threads.js` | fakethreads | FETCH | fake post Threads |
| `maker/fake-ttcomment.js` | fakettcomment | FETCH | fake komentar TikTok |
| `maker/fake-ttprofile.js` | fakettprofile | FETCH | fake profil TikTok |
| `maker/fake-wachannel.js` | fakewachannel | FETCH | fake channel WA |
| `maker/fake-wagroup.js` | fakewagroup | FETCH | fake grup WA |
| `maker/fake-xnxx.js` | fakexnxx | SKIP | fake tampilan XNXX |
| `maker/fake-ytcomment.js` | fakeytcomment | FETCH | fake komentar YT |
| `maker/iqc.js` | iqc | FETCH | fake chat iPhone |
| `maker/msg.js` | msg | FETCH | fake pesan |
| `maker/qc.js` | qc | FETCH | quote chat sticker |
| `maker/reaction.js` | kiss, cry, wave, poke, waifu, neko, shinobu, megumin, bully, cuddle, hug, awoo, kicked, pat, smug, bonk, yeet, blush, smile, highfive, handhold, nom, bite, glomp, slap, kill, happy, wink, dance, cringe | FETCH | 30 reaksi anime waifu.pics |
| `maker/smeme.js` | smeme | FETCH | sticker meme teks |
| `maker/sticker.js` | sticker _(hidden: s, stiker, svid)_ | ADA | buat sticker |
| `maker/templateviral.js` | tviral _(hidden: templateviral)_ | FETCH | katalog template AM/CapCut |
| `maker/text-2-qr.js` | text2qr | FETCH | teks jadi QR |
| `maker/wanted.js` | wanted | FETCH | poster wanted |
| `maker/wasted.js` | wasted | FETCH | efek wasted |

### other

| File | Command (+hidden) | Kelas | Deskripsi |
|---|---|---|---|
| `other/commands.js` | commands | FETCH | daftar command |
| `other/credits.js` | credits, script, thanksto _(hidden: sc)_ | FETCH | kredit bot |
| `other/list-data.js` | listbanned, listtoxic | FETCH | list banned/toxic |
| `other/owner.js` | owner | FETCH | kontak owner |
| `other/pricing.js` | premium, rental _(hidden: prem, rent)_ | FETCH | harga premium/sewa |
| `other/test.js` | disk, ram, server, statistic, ping, run | ADA, FETCH | ping/runtime/server stats |

### owner

| File | Command (+hidden) | Kelas | Deskripsi |
|---|---|---|---|
| `owner/broadcast.js` | broadcast, broadcastgc, broadcastgcsw _(hidden: bc, bcgc, bcgcsw, jpm)_ | FETCH | broadcast owner |
| `owner/jobs.js` | jobs | FETCH | daftar job berjalan |
| `owner/manage-bot.js` | afknotifier, autodownload, backup, backupsc, chatbot, commandsuggestion, disable, enable, gconly, menumusic, noprefix, notifier, public, reactstatus, readmessage, rejectcall, resetlimit, restart, restore, securelabel, aisetting, resetconfig, setapitype, setbroadcastcd, setconfig, setendpoint, setinstruction, setmenu, setmenumusic, setmenumessage, setmodel, setname, setting, setbio, setpp, setcover, setchid, setreply, slowmode, self, typingpresence, updatesc, +prefix, -prefix | ADA, OWNER-BAHAYA | setting bot/backup/restore/update |
| `owner/manage-limit.js` | setlimit, addlimit, dellimit | FETCH | atur limit user |
| `owner/manage-newsletter.js` | setchname, setchdesc, setchpp | FETCH | atur channel WA |
| `owner/manage-plugin.js` | delplugin, getplugin, saveplugin _(hidden: dp, gp, sp)_ | OWNER-BAHAYA | save/get/del plugin |
| `owner/manage-premium.js` | addprem, delprem, cekprem, listprem, setpremprice, setprempayment _(hidden: addpremium, delpremium, cekpremium, listpremium)_ | ADA, FETCH | atur premium + harga |
| `owner/manage-user.js` | +partner, -partner, -user, ban, block, unban, unblock | ADA, FETCH | ban/block/partner user |
| `owner/upload-status.js` | upsw | FETCH | upload status WA |

### partner

| File | Command (+hidden) | Kelas | Deskripsi |
|---|---|---|---|
| `partner/manage-group.js` | groups _(hidden: gc)_ | FETCH | grup partner |
| `partner/manage-limit.js` | +limit, -limit | FETCH | limit ala partner |
| `partner/manage-premium.js` | +premium, -premium _(hidden: +prem, -prem)_ | FETCH | premium ala partner |
| `partner/sticker-command.js` | +cmdstic, -cmdstic | FETCH | command dari sticker |
| `partner/upload-newsletter.js` | playch, playvidch, ptvch, upch | FETCH | upload ke channel |

### tools

| File | Command (+hidden) | Kelas | Deskripsi |
|---|---|---|---|
| `tools/blur-face.js` | blurface | FETCH | blur wajah |
| `tools/cekstatus.js` | cekstatus _(hidden: about)_ | FETCH | cek status WA user |
| `tools/cekwa.js` | cekwa _(hidden: onwa)_ | FETCH | cek nomor terdaftar WA |
| `tools/character-recognition.js` | ocr | FETCH | OCR gambar |
| `tools/colorize.js` | colorize | FETCH | warnai foto BW |
| `tools/convert-webp.js` | toimage, tovideo _(hidden: toimg, tovid)_ | HEAVY | sticker ke gambar/video |
| `tools/duolingo.js` | duolingo _(hidden: duo)_ | SESSION | Duolingo dashboard/learn/auto (cookie) |
| `tools/emoji-gif.js` | emojito _(hidden: emogif)_ | FETCH | emoji jadi GIF |
| `tools/emoji-mix.js` | emojimix _(hidden: mix)_ | FETCH | gabung 2 emoji |
| `tools/enhance.js` | hd _(hidden: enhance)_ | FETCH | HD/upscale gambar (iLoveIMG) |
| `tools/imagetools.js` | imagetools, imgedit, gallery, pinterestimg, redditimg, twitterimg, ytthumb _(hidden: imgtools, itools, image-tools, imageedit, imgtool, imagetool, gallerydl, extractimages, imgextract, gallery-downloader, pindl, pinterestimages, pinterest-image-downloader, redditimages, reddit-image-downloader, twimg, twitterimages, twitter-image-downloader, ytthumbnail, youtubethumb, youtubethumbnail, thumbyt, youtube-thumbnail-downloader)_ | FETCH | tool gambar + gallery + ytthumb |
| `tools/inviteinfo.js` | inviteinfo _(hidden: ceklink)_ | FETCH | info link grup |
| `tools/mlstalk.js` | mlstalk _(hidden: mlbbstalk)_ | SKIP | stalk profil MLBB (rusak live) |
| `tools/morse.js` | morse, dmorse | FETCH | encode/decode morse |
| `tools/newsletter-id.js` | channelid _(hidden: idch, cekidch)_ | FETCH | ID channel dari link |
| `tools/no-background.js` | removebg _(hidden: nobackground)_ | FETCH | hapus background |
| `tools/no-watermark.js` | removewm _(hidden: nowatermark)_ | FETCH | hapus watermark gambar |
| `tools/qr-2-text.js` | qr2text | FETCH | QR jadi teks |
| `tools/screenshot-web.js` | ssweb | FETCH | screenshot website |
| `tools/sfile-upl.js` | sfileupl | FETCH | upload ke sfile.co |
| `tools/sound-effect.js` | bass, blown, chipmunk, deep, earrape, fast, fat, nightcore, reverse, robot, slow, smooth, vibrato, echo, tremolo, cave, haunted, underwater, cursed, dizzy, demonic, alien, ghost, glitch, vintage, telephone, 8d, drunk, helium, muted, underworld, squirrel, boostbass, boosttreble, whisper, darthvader, chipdemon, megaphone, immersive, reverb | HEAVY | 41 efek suara ffmpeg |
| `tools/stalk.js` | dcstalk, ffstalk, igstalk, robloxstalk, ttstalk | FETCH | stalk DC/FF/IG/Roblox/TT |
| `tools/sticker-watermark.js` | swm | HEAVY | sticker + watermark |
| `tools/toaudio.js` | toaudio, tovn _(hidden: tomp3)_ | HEAVY | video ke audio/vn |
| `tools/tourl.js` | tourl | FETCH | upload media jadi URL |

### user-info

| File | Command (+hidden) | Kelas | Deskripsi |
|---|---|---|---|
| `user-info/afk.js` | afk | FETCH | set AFK |
| `user-info/charge-energy.js` | chargeenergy _(hidden: charge)_ | FETCH | isi energi |
| `user-info/claim.js` | claim | FETCH | klaim harian |
| `user-info/daftar.js` | daftar | FETCH | form pendaftaran |
| `user-info/leaderboard.js` | limit, leaderboard | FETCH | leaderboard/limit |
| `user-info/premium.js` | buyprem _(hidden: beliprem, buypremium)_ | ADA | beli premium manual |
| `user-info/profile.js` | profile _(hidden: me)_ | ADA | profil user |
| `user-info/transfer-limit.js` | transferlimit _(hidden: tflimit)_ | FETCH | transfer limit |
| `user-info/wa-me.js` | wame | FETCH | link wa.me |
## lib/scrapers/* roccky_bot (40 file)

Umum: tidak ada axios yang dipakai di plugins/scrapers (axios ada di package.json tapi tak terimpor); transport = fetch bawaan + helper `lib/http.js`/`lib/request.js`. Dep berat hanya cheerio (10 file), form-data (1), ws (2), undici (1), fflate (di owner/manage-bot). Untuk lite (Bun): cheerio bisa diganti regex/HTMLRewriter bawaan Bun; FormData bawaan runtime.

| Scraper | Layanan | Dep | Publik tanpa key? |
|---|---|---|---|
| aio.js | downloader universal (anydownloader/thevidsave) | cheerio | Ya |
| busuu.js | Busuu API | — | Tidak, cookie user [SESSION] |
| capcut.js | CapCut cloud render/search | cheerio | Search ya; render session [SESSION] |
| chatgpt.js / chatgpt-v2.js | ChatGPT web | undici (v2) | Tidak, cookie user [SESSION] |
| douyin.js | Douyin | — | Ya |
| downloader.js | orkestrator FB/TT/YT/dll + fallback | — | Ya (multi-provider publik) |
| duolingo-v2.js | Duolingo API | — | Tidak, cookie user [SESSION] |
| facebook.js | Facebook downloader | cheerio | Ya |
| fdown.js | fdown.vn (FB) | cheerio | Ya |
| fdownloader.js | fdownloader.net (FB) | cheerio, ws | Ya |
| freeai.js | AI gratis (chatbot fallback) | — | Ya |
| google-drive.js | Google Drive | cheerio | Ya |
| gptmail.js | temp mail (akun CapCut) | — | Ya, tapi untuk [SESSION] |
| iloveimg.js | iLoveIMG upscale (hd) | FormData bawaan | Ya (guest) |
| imagetools.js | imagetools.org katalog/ekstrak | — | Ya |
| index.js | loader Scrap | — | — |
| instagram.js | Instagram | — | Ya |
| mediafire.js | MediaFire | cheerio | Ya |
| mindgrasp.js | Mindgrasp guest tools | — | Ya (kuota guest per IP) |
| mlbb.js | MLBB guest protocol | — | Rusak live (3600) [SKIP] |
| pintarnya.js | Pintarnya loker | — | Search publik; cookie opsional |
| pinterest.js | Pinterest search/stalk/board | — | Ya |
| real-y2mate.js | YouTube via y2mate | — | Ya |
| reddit.js | Reddit | cheerio | Ya |
| savefrom.js | SaveFrom (YT) | — | Ya |
| savetik.js | SaveTik (TikTok) | cheerio, ws | Ya |
| search.js | Meloboom, Sticker.ly, GetStickerPack | — | Ya |
| sfile-mobi.js | sfile.co upload | cheerio, form-data | Ya |
| snaptik.js | SnapTik (TikTok) | — | Ya |
| spotisaver.js | Spotify download | — | Ya |
| templateviral.js | templateviral.web.id katalog | — | Ya |
| tiktok.js | tikwm.com | — | Ya |
| twitter.js | fxtwitter/vxtwitter API | — | Ya |
| uploader.js | catbox/uguu/qu.ax upload | FormData bawaan | Ya |
| videy.js | Videy | — | Ya |
| vidsave.js | VidSave | — | Ya |
| y2mate.js | y2-mate.sc (YT) | — | Ya |
| ytdownloaderhub.js | YTDownloaderHub fallback | — | Ya |

API publik gratis tanpa key di `lib/request.js` (tulang punggung maker/tools/ai FETCH): `api.nexray.web.id`, `api.zenzxz.my.id`, `api-faa.my.id`, `api.deline.web.id`, `rynekoo-api.hf.space` (nekolabs), plus `api.waifu.pics` (reaction) dan `aqul-brat.hf.space` (brat). Risiko: layanan pihak ketiga gratis, bisa mati/rate-limit — sama seperti di roccky_bot sekarang.

## Catatan porting

- **ADA (18)** padanan di lite; 4 beda nama: `left`≈goodbye, `gcinfo`≈groupinfo, `statistic`≈stats, `rejectcall`≈anticall. Sisanya sama nama.
- **FETCH bukan berarti copy-paste**: handler roccky_bot memakai Baileys (`sock.sendMedia`, tombol, album, quoted) dan DB/limit/premium sendiri; yang diport adalah logika scraper/API-nya ke `ctx.net` + zapo-js lite. Ukuran file plugin FETCH kebanyakan 0–3 KB; yang besar: tiktok (11 KB), youtube-audio (20 KB), templateviral (23 KB), pintarnya/loker (28 KB), imagetools (17 KB), social (6 KB), pinterest (6 KB).
- **Quiz (54 nama)**: data JSON lokal `media/Text/*.json` total 680 KB untuk 18 kuis — porting = salin JSON + factory sederhana; lite sudah punya math/tebak/jawab sebagai pola.
- **Bun.Image** di lite (sudah dipakai sticker) menutup sebagian kebutuhan sharp: resize/convert webp/png/jpg ringan bisa lokal tanpa dep; yang tetap HEAVY adalah ffmpeg (audio/video/sticker animasi) dan render.
- **SESSION (6)**: chatgpt, busuu, capcut+ccrender, duolingo, fbprivate — butuh penyimpanan cookie terenkripsi per user + login flow; jangan port sebelum lite punya pola session.
- **APIKEY (13)**: semua alias text-generation (ai/claude/deepseek/dll) satu gateway owner; di lite cukup 1 command `ai` + config key, bukan 13.
- **OWNER-BAHAYA (46)**: manage-bot (43 dari 44 nama; backup/restore/updatesc/setconfig/setendpoint/restart/dll, 1 nama rejectcall terhitung ADA) + manage-plugin (saveplugin/getplugin/delplugin). Eval/shell murni tidak ditemukan di plugins. Broadcast/jobs/ban/block owner tetap FETCH tapi owner-only.
- **SKIP (2)**: fakexnxx (adult), mlstalk (rusak live).
- Urutan porting masuk akal: (1) maker/tools API publik + reaction + quiz, (2) download/explore scraper publik, (3) admin-tools/group/user-info WA-native+DB, (4) ai FETCH (image/suno/nanobanana/mindgrasp), (5) sisanya sesuai keputusan session/apikey.
