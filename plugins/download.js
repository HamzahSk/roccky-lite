// commands: douyin, doump3, douvn, facebook, fbmp3, fbvn, gdrive, instagram, mediafire, pin, socialdl, reddit, spotify, terabox, tiktok, tikwm, ttmp3, ttvn, twitter, videy, ytmp3, ytmp4, ytinfo, ytplaylist, ytmulti, ytformats, ytstatus
// category: download
// description: download TikTok/Douyin/FB/IG/X/Pinterest/Reddit/YouTube/Spotify/Terabox/MediaFire/GDrive/Videy
// Porting plugins/download/* roccky_bot. Scraper di lib/scrapers-lite/
// download.js (ctx.net: cap + SSRF), media selalu spool disk lalu
// ctx.ui.sendMedia/sendAlbum. Hasil: media + card thumbnail berisi info
// dan tombol format lain (id = payload command, body = fallback teks).
// Tanpa ffmpeg: audio hanya dari track yang memang disediakan platform/
// provider (TikTok music, FB audio m4a, YT/Spotify mp3 provider).
import {
  tiktok, douyin, facebook, instagram, twitter, reddit, getPin, mediafire,
  gdrive, videy, spotifyDownload, terabox, ytDownload, ytInfo, ytPlaylist,
  ytHubHealth, ytId, detectPlatform, extractUrl, fmtDuration, fmtBytes, fail,
} from '../lib/scrapers-lite/download.js';

const trunc = (s, n) => (String(s || '').length > n ? `${String(s).slice(0, n - 1)}…` : String(s || ''));

export default {
  commands: ['douyin', 'doump3', 'douvn', 'facebook', 'fbmp3', 'fbvn', 'gdrive',
    'instagram', 'mediafire', 'pin', 'socialdl', 'reddit', 'spotify', 'terabox',
    'tiktok', 'tikwm', 'ttmp3', 'ttvn', 'twitter', 'videy', 'ytmp3', 'ytmp4',
    'ytinfo', 'ytplaylist', 'ytmulti', 'ytformats', 'ytstatus'],
  category: 'download',
  async run(ctx) {
    const { client, jid, command, text, net, ui, prefix, state, sender } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const quoted = ctx.event?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const quotedText = quoted?.conversation || quoted?.extendedTextMessage?.text
      || quoted?.imageMessage?.caption || quoted?.videoMessage?.caption || '';
    const input = extractUrl(text) || extractUrl(quotedText);
    const tokens = String(text || '').trim().split(/\s+/).filter(Boolean);
    const opts = tokens.filter((t) => !/^https?:\/\//i.test(t)).map((t) => t.toLowerCase());

    // Spool URL media lalu kirim; return ukuran byte terkirim.
    async function sendUrl(url, { type, caption, fileName, seconds } = {}) {
      const spool = await net.spool(url, { maxBytes: ctx.config.mediaMaxBytes, timeoutMs: 60_000 });
      try {
        const ct = spool.contentType || '';
        const kind = type || (/^image\//.test(ct) ? 'image' : /^video\//.test(ct) ? 'video'
          : /^audio\//.test(ct) ? 'audio' : 'document');
        await ui.sendMedia(client, jid, {
          type: kind, media: spool.path, mimetype: ct || undefined,
          caption: ['image', 'video', 'document'].includes(kind) ? caption : undefined,
          fileName: kind === 'document' ? fileName : undefined, seconds,
        });
        return spool.size;
      } finally { spool.cleanup(); }
    }
    // Banyak foto/video: album (spool semua, cap 10), caption di item pertama.
    async function sendMediaList(media, caption) {
      const items = media.slice(0, 10);
      if (items.length === 1) return sendUrl(items[0].url, { type: items[0].type, caption });
      const spools = [];
      try {
        for (const item of items) {
          spools.push(await net.spool(item.url, { maxBytes: ctx.config.mediaMaxBytes, timeoutMs: 60_000 }));
        }
        await ui.sendAlbum(client, jid, spools.map((spool, i) => ({
          type: items[i].type === 'video' ? 'video' : 'image',
          media: spool.path, mimetype: spool.contentType || undefined,
          gifPlayback: items[i].gif || undefined,
          caption: i === 0 ? caption : undefined,
        })));
        return spools.reduce((a, s) => a + s.size, 0);
      } finally { spools.forEach((s) => s.cleanup()); }
    }
    // Card info + tombol format; body selalu memuat fallback teks manual.
    async function card({ title, lines = [], thumbnailUrl, buttons = [] }) {
      const fallback = buttons.map((b, i) => `${i + 1}. ${b.text} — ketik ${b.id}`);
      const body = [...lines.filter(Boolean),
        ...(fallback.length ? ['', 'Format lain:', ...fallback] : [])].join('\n');
      await ui.sendCard(client, jid, {
        title: trunc(title || 'Download', 60), body, thumbnailUrl,
        buttons, net, footer: 'roccky-lite • download',
      }).catch(() => send([title && `*${title}*`, body].filter(Boolean).join('\n')));
    }
    const infoLines = (d, size) => [
      d.title && trunc(d.title, 200),
      d.author && `👤 ${d.author}`,
      fmtDuration(d.duration) && `⏱️ ${fmtDuration(d.duration)}`,
      fmtBytes(size) && `📦 ${fmtBytes(size)}`,
    ];
    const usage = (example, extra = '') => send(
      `👉🏻 *Contoh*: ${prefix}${command} ${example}${extra ? `\n${extra}` : ''}`);

    // Jalankan dengan progress edit + error jujur.
    async function job(label, work) {
      const progress = await ui.sendProgress(client, jid, `⏳ ${label}…`).catch(() => null);
      try {
        const done = await work(progress);
        await progress?.done(done || `✅ ${label} selesai.`);
      } catch (e) {
        const msg = `❌ ${e.message || 'Download gagal.'}`;
        if (progress) await progress.done(msg); else await send(msg);
      }
    }

    try {
      // ---------- TikTok ----------
      if (['tiktok', 'tikwm', 'ttmp3', 'ttvn'].includes(command)) {
        if (!input) return usage('https://vt.tiktok.com/ZSUYJLQfg/',
          `🎬 ${prefix}tiktok <url> video tanpa WM • 🎞️ ${prefix}tikwm <url> dengan WM\n🎵 ${prefix}ttmp3 <url> MP3 • 🎙️ ${prefix}ttvn <url> voice note`);
        return job('Mengambil TikTok', async (p) => {
          const d = await tiktok(net, input);
          let size;
          if (command === 'ttmp3' || command === 'ttvn') {
            if (!d.music) throw fail('TikTok ini tidak menyediakan audio terpisah.');
            size = await sendUrl(d.music, { type: command === 'ttvn' ? 'vn' : 'audio', seconds: d.duration });
          } else if (d.images.length) {
            size = await sendMediaList(d.images.map((url) => ({ type: 'image', url })),
              trunc(d.title || 'TikTok foto', 300));
            if (d.music) await sendUrl(d.music, { type: 'audio' }).catch(() => {});
          } else {
            const url = command === 'tikwm' ? (d.wmplay || d.play) : d.play;
            if (!url) throw fail('TikWM tidak mengembalikan video untuk tautan ini.');
            size = await sendUrl(url, { type: 'video', caption: trunc(d.title || 'TikTok', 300), seconds: d.duration });
          }
          await card({
            title: '🎵 TikTok', lines: infoLines(d, size), thumbnailUrl: d.thumbnail,
            buttons: [
              { text: '🎬 MP4', id: `${prefix}tiktok ${input}` },
              { text: '🎵 MP3', id: `${prefix}ttmp3 ${input}` },
              { text: '🎙️ VN', id: `${prefix}ttvn ${input}` },
            ],
          });
          return '✅ TikTok terkirim.';
        });
      }

      // ---------- Douyin ----------
      if (['douyin', 'doump3', 'douvn'].includes(command)) {
        if (!input) return usage('https://v.douyin.com/if894Bb/');
        return job('Mengambil Douyin', async () => {
          const d = await douyin(net, input);
          let size;
          if (command === 'doump3' || command === 'douvn') {
            if (!d.music) {
              throw fail('Audio terpisah tidak disediakan Douyin untuk postingan ini dan lite tanpa ffmpeg '
                + `tidak bisa mengekstraknya. Ambil videonya: ${prefix}douyin ${input}`);
            }
            size = await sendUrl(d.music, { type: command === 'douvn' ? 'vn' : 'audio', seconds: d.duration });
          } else {
            size = await sendMediaList(d.media, trunc(d.title || 'Douyin', 300));
          }
          await card({
            title: '🎵 Douyin', lines: infoLines(d, size), thumbnailUrl: d.thumbnail,
            buttons: [
              { text: '🎬 Video/Foto', id: `${prefix}douyin ${input}` },
              { text: '🎵 MP3', id: `${prefix}doump3 ${input}` },
              { text: '🎙️ VN', id: `${prefix}douvn ${input}` },
            ],
          });
          return '✅ Douyin terkirim.';
        });
      }

      // ---------- Facebook ----------
      if (['facebook', 'fbmp3', 'fbvn'].includes(command)) {
        if (!input) return usage('https://www.facebook.com/share/v/1CEcqKVKnv/',
          `🎬 ${prefix}facebook <url> [360p|720p|list] • 🎵 ${prefix}fbmp3 <url> • 🎙️ ${prefix}fbvn <url>`);
        return job('Mengambil Facebook', async () => {
          const d = await facebook(net, input);
          if (opts.includes('list') || opts.includes('info')) {
            await card({
              title: '📥 Facebook', lines: [...infoLines(d),
                ...d.variants.map((v) => `🎬 MP4 ${v.height}p — ${prefix}facebook ${input} ${v.height}p`),
                d.audio ? `🎵 Audio m4a${d.audio.bitrate ? ` ${d.audio.bitrate}kbps` : ''} — ${prefix}fbmp3 ${input}` : '🎵 Audio terpisah tidak tersedia'],
              thumbnailUrl: d.thumbnail,
              buttons: [
                ...d.variants.slice(0, 2).map((v) => ({ text: `🎬 ${v.height}p`, id: `${prefix}facebook ${input} ${v.height}p` })),
                { text: '🎵 Audio', id: `${prefix}fbmp3 ${input}` },
              ],
            });
            return '✅ Info Facebook terkirim.';
          }
          let size;
          if (command === 'fbmp3' || command === 'fbvn') {
            if (!d.audio) {
              throw fail(d.hasAudio
                ? 'Track audio terpisah tidak ditemukan di halaman ini; lite tanpa ffmpeg tidak bisa mengekstraknya dari video.'
                : 'Video Facebook ini tidak punya audio.');
            }
            size = await sendUrl(d.audio.url, { type: command === 'fbvn' ? 'vn' : 'audio', seconds: d.duration });
          } else {
            const wanted = Number(opts.find((o) => /^\d{3,4}p?$/.test(o))?.replace('p', '')) || 720;
            const sorted = [...d.variants].sort((a, b) => b.height - a.height);
            const chosen = sorted.find((v) => v.height <= wanted) || sorted.at(-1);
            size = await sendUrl(chosen.url, {
              type: 'video', seconds: d.duration,
              caption: trunc(`${d.title || 'Video Facebook'} (${chosen.height}p)`, 300),
            });
          }
          await card({
            title: '📥 Facebook', lines: infoLines(d, size), thumbnailUrl: d.thumbnail,
            buttons: [
              { text: '🎬 MP4', id: `${prefix}facebook ${input}` },
              { text: '🎵 Audio', id: `${prefix}fbmp3 ${input}` },
              { text: '🎙️ VN', id: `${prefix}fbvn ${input}` },
            ],
          });
          return '✅ Facebook terkirim.';
        });
      }

      // ---------- Instagram / X / Reddit / Pinterest pin ----------
      const SOCIAL = {
        instagram: { label: 'Instagram', example: 'https://www.instagram.com/p/CK0tLXyAzEI/', get: instagram },
        twitter: { label: 'X/Twitter', example: 'https://twitter.com/mosidik/status/1475812845249957889', get: twitter },
        reddit: { label: 'Reddit', example: 'https://www.reddit.com/r/.../comments/...', get: reddit },
      };
      if (SOCIAL[command]) {
        const spec = SOCIAL[command];
        if (!input) return usage(spec.example);
        return job(`Mengambil ${spec.label}`, async () => {
          const d = await spec.get(net, input);
          const size = await sendMediaList(d.media, trunc(d.title || spec.label, 300));
          await card({
            title: `📥 ${spec.label}`,
            lines: [...infoLines(d, size), d.media.length > 1 && `🖼️ ${d.media.length} media`],
            thumbnailUrl: d.thumbnail,
            buttons: [{ text: '🔁 Download lagi', id: `${prefix}${command} ${input}` }],
          });
          return `✅ ${spec.label} terkirim.`;
        });
      }
      if (command === 'pin') {
        const pinInput = input || tokens[0];
        if (!pinInput) return usage('https://pin.it/5fXaAWE/', `Atau ID pin: ${prefix}pin 543387511310747191`);
        return job('Mengambil pin Pinterest', async () => {
          const pin = await getPin(net, pinInput);
          const media = pin.media.filter((m) => m.type !== 'hls')
            .map((m) => ({ type: m.type === 'video' ? 'video' : 'image', url: m.url, gif: m.type === 'gif' }));
          if (!media.length) throw fail(`Pin ini hanya tersedia sebagai stream HLS, belum ada MP4 yang bisa dikirim bot.\n${pin.url || ''}`);
          const caption = [pin.title || 'Pinterest pin',
            pin.pinner?.username && `📌 @${pin.pinner.username}${pin.saves ? ` • ${pin.saves.toLocaleString('id-ID')} saves` : ''}`,
            pin.url].filter(Boolean).join('\n');
          const size = await sendMediaList(media, trunc(caption, 300));
          await card({
            title: '📌 Pinterest',
            lines: [pin.title, pin.pinner?.username && `👤 @${pin.pinner.username}`,
              fmtBytes(size) && `📦 ${fmtBytes(size)}`, pin.url],
            thumbnailUrl: pin.cover,
            buttons: [
              { text: '🖼️ Mirip', id: `${prefix}pinmirip ${pin.url || pin.id}` },
              { text: '🔁 Download lagi', id: `${prefix}pin ${pin.id}` },
            ],
          });
          return '✅ Pin terkirim.';
        });
      }

      // ---------- socialdl universal ----------
      if (command === 'socialdl') {
        if (!input) {
          return send(`📥 *Social downloader*\n${prefix}socialdl <url> [--info] [--audio]\n`
            + 'Platform: Facebook, Instagram, X/Twitter, Pinterest, Reddit, TikTok, Douyin, YouTube.');
        }
        const platform = detectPlatform(input);
        if (!platform) return send('❌ Platform belum didukung. Gunakan URL Facebook, Instagram, X/Twitter, Pinterest, Reddit, TikTok, Douyin, atau YouTube.');
        const wantAudio = opts.includes('--audio') || opts.includes('audio');
        const wantInfo = opts.includes('--info') || opts.includes('info');
        if (wantInfo) {
          const map = {
            facebook: `${prefix}facebook ${input} list`, tiktok: `${prefix}tiktok ${input}`,
            youtube: `${prefix}ytinfo ${input}`, instagram: `${prefix}instagram ${input}`,
            twitter: `${prefix}twitter ${input}`, reddit: `${prefix}reddit ${input}`,
            pinterest: `${prefix}pin ${input}`, douyin: `${prefix}douyin ${input}`,
          };
          return send(`📥 *${platform}*\nInfo/format: ketik ${map[platform]}\nDownload: ${prefix}socialdl ${input}${wantAudio ? ' --audio' : ''}`);
        }
        // Delegasikan ke command platform (payload sama seperti tombol).
        const target = {
          facebook: wantAudio ? 'fbmp3' : 'facebook', tiktok: wantAudio ? 'ttmp3' : 'tiktok',
          douyin: wantAudio ? 'doump3' : 'douyin', youtube: wantAudio ? 'ytmp3' : 'ytmp4',
          instagram: 'instagram', twitter: 'twitter', reddit: 'reddit', pinterest: 'pin',
        }[platform];
        if (wantAudio && ['instagram', 'twitter', 'reddit', 'pinterest'].includes(platform)) {
          return send(`❌ Audio terpisah tidak disediakan ${platform} dan lite tanpa ffmpeg tidak bisa mengekstraknya. `
            + `Ambil medianya: ${prefix}${target} ${input}`);
        }
        const plugin = await ctx.registry.resolve(target).catch(() => null);
        if (!plugin) return send(`❌ Command ${prefix}${target} tidak tersedia.`);
        return plugin.run({ ...ctx, command: target, text: input });
      }

      // ---------- File: MediaFire / GDrive / Videy / Spotify / Terabox ----------
      if (command === 'mediafire' || command === 'gdrive') {
        if (!input) return usage(command === 'mediafire'
          ? 'https://www.mediafire.com/file/1fqjqg7e8e2v3ao/YOWA.apk/file/'
          : 'https://drive.google.com/file/d/1YTD7Ymux9puFNqu__5WPlYdFZHcGI3Wz/view');
        return job(`Mengambil ${command === 'mediafire' ? 'MediaFire' : 'Google Drive'}`, async () => {
          const d = command === 'mediafire' ? await mediafire(net, input) : await gdrive(net, input);
          if (d.size && d.size > ctx.config.mediaMaxBytes) {
            throw fail(`File ${fmtBytes(d.size)} melebihi batas bot ${fmtBytes(ctx.config.mediaMaxBytes)}. `
              + `Unduh langsung: ${d.downloadUrl}`);
          }
          const size = await sendUrl(d.downloadUrl, {
            type: 'document', fileName: d.name,
            caption: `📄 ${d.name}${fmtBytes(d.size) ? ` • ${fmtBytes(d.size)}` : ''}`,
          });
          return `✅ ${d.name} terkirim (${fmtBytes(size) || 'ukuran tidak diketahui'}).`;
        });
      }
      if (command === 'videy') {
        if (!input) return usage('https://videy.co/v?id=7ZH1ZRIF');
        return job('Mengambil Videy', async () => {
          const d = videy(input);
          let lastError;
          for (const url of d.candidates) {
            try {
              const size = await sendUrl(url, { type: 'video', caption: '🎬 Videy' });
              return `✅ Videy terkirim (${fmtBytes(size) || '?'}).`;
            } catch (e) { lastError = e; }
          }
          throw fail(`Video Videy tidak ditemukan atau sudah dihapus (${lastError?.message || 'CDN menolak'}).`);
        });
      }
      if (command === 'spotify') {
        if (!input) return usage('https://open.spotify.com/track/3CBxVM0zGj41BQtE6m7gwb',
          `Cari lagu: ${prefix}spotsearch <judul> • Putar langsung: ${prefix}spotplay <judul>`);
        return job('Mengambil Spotify', async () => {
          const d = await spotifyDownload(net, input);
          if (!d.downloadUrl) throw fail('Provider Spotify tidak memberikan tautan audio.');
          const size = await sendUrl(d.downloadUrl, { type: 'audio', seconds: d.duration });
          await card({
            title: '🎵 Spotify', lines: infoLines(d, size), thumbnailUrl: d.thumbnail,
            buttons: [{ text: '🔁 Download lagi', id: `${prefix}spotify ${input}` }],
          });
          return '✅ Spotify terkirim.';
        });
      }
      if (command === 'terabox') {
        const key = `terabox:${sender}`;
        const pick = /^\d+$/.test(tokens[0] || '') ? Number(tokens[0]) : null;
        if (pick) {
          const saved = state.get(key);
          const item = saved?.exp > Date.now() ? saved.items[pick - 1] : null;
          if (!item) return send(`❌ Pilihan tidak ada/kedaluwarsa. Ulangi: ${prefix}terabox <url share>`);
          return job('Mengunduh Terabox', async () => {
            const size = await sendUrl(item.downloadUrl, {
              type: 'document', fileName: item.name, caption: `📄 ${item.name}`,
            });
            return `✅ ${item.name} terkirim (${fmtBytes(size) || '?'}).`;
          });
        }
        if (!input) return usage('https://www.1024tera.com/wap/share/filelist?surl=YrsEOjBk-sgaswPZ6NVozA');
        return job('Membaca Terabox', async () => {
          const items = await terabox(net, input);
          state.set(key, { items, exp: Date.now() + 10 * 60_000 });
          const body = ['🗃️ *Terabox*', '',
            ...items.map((f, i) => `${i + 1}. ${f.name}${f.sizeText ? ` (${f.sizeText})` : ''}\n   ketik ${prefix}terabox ${i + 1}`),
          ].join('\n');
          await ui.sendList(client, jid, {
            text: body, footer: 'Ketuk file untuk mengunduh (berlaku 10 menit)',
            buttonTitle: 'Pilih file',
            sections: [{
              title: 'File Terabox',
              rows: items.slice(0, 10).map((f, i) => ({
                title: trunc(f.name, 24), description: f.sizeText || '',
                id: `${prefix}terabox ${i + 1}`,
              })),
            }],
          }).catch(() => send(body));
          return '✅ Daftar Terabox terkirim.';
        });
      }

      // ---------- YouTube ----------
      if (command === 'ytmp3' || command === 'ytmp4') {
        const target = input || tokens.find((t) => ytId(t));
        if (!target) return usage('https://youtu.be/jNQXAC9IVRw',
          `🎵 ${prefix}ytmp3 <url> • 🎬 ${prefix}ytmp4 <url> (kualitas tetap provider ±720p)`);
        if (opts.includes('list')) {
          return send('🎥 *Kualitas YouTube lite*\nProvider GET yang tersedia hanya memberi MP3 standar dan MP4 ±720p '
            + '(pilihan bitrate/resolusi butuh provider POST yang belum didukung ctx.net lite).\n'
            + `Ketik ${prefix}ytmp3 ${target} atau ${prefix}ytmp4 ${target}`);
        }
        return job(`Mengonversi YouTube ${command === 'ytmp3' ? 'MP3' : 'MP4'}`, async (p) => {
          const format = command === 'ytmp3' ? 'mp3' : 'mp4';
          const d = await ytDownload(net, target, format,
            (stage) => { p?.update(`⏳ YouTube: ${stage}…`); });
          const size = await sendUrl(d.downloadUrl, {
            type: format === 'mp3' ? 'audio' : 'video',
            caption: trunc(d.title || 'YouTube', 300),
          });
          await card({
            title: '🎬 YouTube',
            lines: [d.title, `🎞️ ${format.toUpperCase()}${format === 'mp4' ? ' ±720p' : ''}`,
              fmtBytes(size) && `📦 ${fmtBytes(size)}`],
            thumbnailUrl: d.thumbnail,
            buttons: [
              { text: '🎵 MP3', id: `${prefix}ytmp3 ${target}` },
              { text: '🎬 MP4', id: `${prefix}ytmp4 ${target}` },
            ],
          });
          return '✅ YouTube terkirim.';
        });
      }
      if (command === 'ytinfo') {
        const target = input || tokens.find((t) => ytId(t));
        if (!target) return usage('https://youtu.be/jNQXAC9IVRw');
        return job('Mengambil info YouTube', async () => {
          const d = await ytInfo(net, target);
          await card({
            title: '🎬 YouTube info',
            lines: [d.title, d.author && `👤 ${d.author}`, d.url],
            thumbnailUrl: d.thumbnail,
            buttons: [
              { text: '🎵 MP3', id: `${prefix}ytmp3 ${d.url}` },
              { text: '🎬 MP4', id: `${prefix}ytmp4 ${d.url}` },
            ],
          });
          return '✅ Info YouTube terkirim.';
        });
      }
      if (command === 'ytplaylist') {
        const target = input || tokens[0];
        if (!target) return usage('https://www.youtube.com/playlist?list=PL...',
          `Unduh item: ${prefix}ytplaylist <url> --send 1,3 [--video] (maks 3, default MP3)`);
        const sendIdx = opts.indexOf('--send');
        const selection = sendIdx >= 0 ? (opts[sendIdx + 1] || '1') : null;
        const asVideo = opts.includes('--video');
        return job('Membaca playlist YouTube', async (p) => {
          const d = await ytPlaylist(net, target);
          if (!d.items.length) throw fail('Playlist kosong atau tidak tersedia.');
          if (selection) {
            const numbers = [...new Set(selection.split(',').flatMap((part) => {
              const [a, b] = part.split('-').map(Number);
              return b ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [a];
            }))].filter((n) => n >= 1).slice(0, 3);
            const chosen = numbers.map((n) => d.items[n - 1]).filter(Boolean);
            if (!chosen.length) throw fail('Nomor playlist tidak tersedia.');
            const failed = [];
            for (const [i, item] of chosen.entries()) {
              await p?.update(`⏳ Playlist ${i + 1}/${chosen.length}: ${trunc(item.title, 60)}…`);
              try {
                const dl = await ytDownload(net, item.url, asVideo ? 'mp4' : 'mp3');
                await sendUrl(dl.downloadUrl, {
                  type: asVideo ? 'video' : 'audio', caption: trunc(item.title, 300),
                });
              } catch { failed.push(item.title); }
            }
            if (failed.length) throw fail(`Gagal mengunduh: ${failed.join(', ')}.`);
            return `✅ ${chosen.length} item playlist terkirim.`;
          }
          const shown = d.items.slice(0, 10);
          const body = [`📋 *${d.title}*`, `Total ${d.items.length} video`, '',
            ...shown.map((item, i) => `${i + 1}. ${item.title}\n   🎵 ${prefix}ytmp3 ${item.url} • 🎬 ${prefix}ytmp4 ${item.url}`),
            '', `Unduh beberapa: ${prefix}ytplaylist ${target} --send 1,2`].join('\n');
          await ui.sendList(client, jid, {
            text: body, footer: 'Ketuk untuk MP3', buttonTitle: 'Pilih video',
            sections: [{
              title: trunc(d.title, 24),
              rows: shown.map((item) => ({
                title: trunc(item.title, 24), description: item.author || '',
                id: `${prefix}ytmp3 ${item.url}`,
              })),
            }],
          }).catch(() => send(body));
          return '✅ Playlist terkirim.';
        });
      }
      if (command === 'ytmulti') {
        const urls = [...new Set(tokens.map((t) => ytId(t)).filter(Boolean))].slice(0, 3);
        if (!urls.length) return usage('<url1> <url2> [--audio]', 'Maksimal 3 URL YouTube per perintah.');
        const asAudio = opts.includes('--audio');
        return job('Mengunduh multi YouTube', async (p) => {
          const failed = [];
          for (const [i, id] of urls.entries()) {
            await p?.update(`⏳ Multi ${i + 1}/${urls.length}…`);
            try {
              const dl = await ytDownload(net, id, asAudio ? 'mp3' : 'mp4');
              await sendUrl(dl.downloadUrl, {
                type: asAudio ? 'audio' : 'video', caption: trunc(dl.title || 'YouTube', 300),
              });
            } catch { failed.push(id); }
          }
          if (failed.length) throw fail(`${failed.length} URL gagal diproses: ${failed.join(', ')}`);
          return `✅ ${urls.length} video terkirim.`;
        });
      }
      if (command === 'ytformats') {
        return send('📥 *Format YouTube lite*\n'
          + '🎵 MP3 standar — ' + `${prefix}ytmp3 <url>\n`
          + '🎬 MP4 ±720p — ' + `${prefix}ytmp4 <url>\n`
          + 'Pilihan bitrate/resolusi lain (wav/m4a/flac, 1080p–4K) di roccky_bot '
          + 'memakai provider POST; ctx.net lite saat ini hanya GET, jadi belum tersedia. '
          + 'Batas ukuran mengikuti config media bot.');
      }
      if (command === 'ytstatus') {
        return job('Mengecek status downloader', async () => {
          let hub = 'tidak merespons';
          try {
            const data = await ytHubHealth(net);
            hub = data?.ok === false ? 'tidak aktif' : 'merespons';
          } catch { /* tetap tidak merespons */ }
          await send(`📥 *Status downloader*\nYTDownloaderHub: ${hub}\n`
            + 'Jalur lite: y2-mate (GET) untuk MP3/MP4, yt-meta untuk search/playlist.\n'
            + `Format: ${prefix}ytformats`);
          return '✅ Status terkirim.';
        });
      }
    } catch (e) {
      await send(`❌ ${e.message || 'Download gagal.'}`);
    }
  },
};
