// commands: lyric, meloboom, loker, pinimg, pinvid, pingif, pinstalk, pinboard, pinmirip, spotplay, spotsearch, stickerpack, stickerly, ttphoto, wallcraft, play, ytsearch, playvideo
// category: explore
// description: lirik/ringtone/loker/Pinterest/Spotify/sticker/foto TikTok/wallpaper/YouTube play+search
// Porting plugins/explore/* roccky_bot (busuu SESSION dan ptv yang sudah
// ada di media tidak diport di sini). Hasil pencarian = sendList (row id
// = payload command) + fallback teks bernomor di body; pilihan nomor
// disimpan singkat di ctx.state per pengirim seperti ExploreSession asal.
import { rmSync } from 'node:fs';
import {
  lyricSearch, meloboom, spotifySearch, ttPhotoSearch, wallcraftSearch,
  stickerPackSearch, stickerPackDetail, stickerlySearch, pinSearch,
  pinSearchVideos, pinSearchGifs, pinStalk, pinBoard, pinSimilar, ytSearch,
  lokerSearch, lokerSimilar, lokerCategories, lokerLocations,
} from '../lib/scrapers-lite/explore.js';
import {
  spotifyDownload, ytDownload, fmtDuration, fmtBytes, fail,
} from '../lib/scrapers-lite/download.js';

const trunc = (s, n) => (String(s || '').length > n ? `${String(s).slice(0, n - 1)}…` : String(s || ''));
const TTL = 10 * 60_000;

export default {
  commands: ['lyric', 'meloboom', 'loker', 'pinimg', 'pinvid', 'pingif', 'pinstalk',
    'pinboard', 'pinmirip', 'spotplay', 'spotsearch', 'stickerpack', 'stickerly',
    'ttphoto', 'wallcraft', 'play', 'ytsearch', 'playvideo'],
  category: 'explore',
  async run(ctx) {
    const { client, jid, command, text, net, ui, prefix, state, sender } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    const tokens = arg.split(/\s+/).filter(Boolean);

    async function sendUrl(url, { type, caption, seconds } = {}) {
      const spool = await net.spool(url, { maxBytes: ctx.config.mediaMaxBytes, timeoutMs: 60_000 });
      try {
        const ct = spool.contentType || '';
        const kind = type || (/^image\//.test(ct) ? 'image' : /^video\//.test(ct) ? 'video'
          : /^audio\//.test(ct) ? 'audio' : 'document');
        await ui.sendMedia(client, jid, {
          type: kind, media: spool.path, mimetype: ct || undefined,
          caption: ['image', 'video', 'document'].includes(kind) ? caption : undefined, seconds,
        });
        return spool.size;
      } finally { spool.cleanup(); }
    }
    async function sendAlbumUrls(urls, caption) {
      const items = urls.slice(0, 10);
      if (items.length === 1) return sendUrl(items[0], { type: 'image', caption });
      const spools = [];
      try {
        for (const url of items) {
          spools.push(await net.spool(url, { maxBytes: ctx.config.mediaMaxBytes, timeoutMs: 60_000 }));
        }
        await ui.sendAlbum(client, jid, spools.map((spool, i) => ({
          type: 'image', media: spool.path, mimetype: spool.contentType || undefined,
          caption: i === 0 ? caption : undefined,
        })));
        return spools.reduce((a, s) => a + s.size, 0);
      } finally { spools.forEach((s) => s.cleanup()); }
    }
    async function card({ title, lines = [], thumbnailUrl, buttons = [] }) {
      const fallback = buttons.map((b, i) => `${i + 1}. ${b.text} — ketik ${b.id}`);
      const body = [...lines.filter(Boolean),
        ...(fallback.length ? ['', 'Pilihan:', ...fallback] : [])].join('\n');
      await ui.sendCard(client, jid, {
        title: trunc(title || 'Explore', 60), body, thumbnailUrl,
        buttons, net, footer: 'roccky-lite • explore',
      }).catch(() => send([title && `*${title}*`, body].filter(Boolean).join('\n')));
    }
    // List hasil + fallback teks lengkap di body (tombol bisa tak render).
    async function resultList({ heading, lines, rows, footer }) {
      const body = [heading, '', ...lines].join('\n');
      await ui.sendList(client, jid, {
        text: body, footer: footer || 'Ketuk hasil untuk membuka',
        buttonTitle: 'Pilih hasil',
        sections: [{ title: trunc(heading.replace(/\*/g, ''), 24), rows: rows.slice(0, 10) }],
      }).catch(() => send(body));
    }
    async function job(label, work) {
      const progress = await ui.sendProgress(client, jid, `⏳ ${label}…`).catch(() => null);
      try {
        const done = await work(progress);
        await progress?.done(done || `✅ ${label} selesai.`);
      } catch (e) {
        const msg = `❌ ${e.message || 'Gagal.'}`;
        if (progress) await progress.done(msg); else await send(msg);
      }
    }
    const savePick = (name, items) => state.set(`explore:${name}:${sender}`, { items, exp: Date.now() + TTL });
    const loadPick = (name) => {
      const saved = state.get(`explore:${name}:${sender}`);
      return saved?.exp > Date.now() ? saved.items : null;
    };
    const pickNumber = /^\d+$/.test(arg) ? Number(arg) : null;
    const usage = (example) => send(`👉🏻 *Contoh*: ${prefix}${command} ${example}`);

    try {
      // ---------- Lirik ----------
      if (command === 'lyric') {
        if (pickNumber) {
          const items = loadPick('lyric');
          const item = items?.[pickNumber - 1];
          if (!item) return send(`❌ Pilihan tidak ada/kedaluwarsa. Cari lagi: ${prefix}lyric <judul>`);
          return send(`🎼 *${item.track}*${item.artist ? ` — ${item.artist}` : ''}\n\n${item.lyrics}`);
        }
        if (!arg) return usage('Army dreamers');
        return job('Mencari lirik', async () => {
          const items = await lyricSearch(net, arg);
          savePick('lyric', items);
          await resultList({
            heading: `🎼 *Lirik: ${arg}*`,
            lines: items.map((r, i) => `${i + 1}. ${r.track}${r.artist ? ` — ${r.artist}` : ''}\n   ketik ${prefix}lyric ${i + 1}`),
            rows: items.map((r, i) => ({
              title: trunc(r.track, 24), description: r.artist || '', id: `${prefix}lyric ${i + 1}`,
            })),
          });
          return '✅ Hasil lirik terkirim.';
        });
      }

      // ---------- Meloboom ----------
      if (command === 'meloboom') {
        if (pickNumber) {
          const item = loadPick('meloboom')?.[pickNumber - 1];
          if (!item) return send(`❌ Pilihan tidak ada/kedaluwarsa. Cari lagi: ${prefix}meloboom <kata>`);
          return job('Mengambil ringtone', async () => {
            await sendUrl(item.audio, { type: 'audio' });
            return `✅ ${item.title} terkirim.`;
          });
        }
        if (!arg) return usage('samsung');
        return job('Mencari ringtone Meloboom', async () => {
          const items = await meloboom(net, arg);
          savePick('meloboom', items);
          await resultList({
            heading: `📢 *Meloboom: ${arg}*`,
            lines: items.map((r, i) => `${i + 1}. ${r.title}\n   ketik ${prefix}meloboom ${i + 1}`),
            rows: items.map((r, i) => ({
              title: trunc(r.title, 24), description: 'Ringtone', id: `${prefix}meloboom ${i + 1}`,
            })),
          });
          return '✅ Hasil Meloboom terkirim.';
        });
      }

      // ---------- Spotify play/search ----------
      if (command === 'spotsearch') {
        if (!arg) return usage('heat abnormal');
        return job('Mencari Spotify', async () => {
          const items = await spotifySearch(net, arg);
          await resultList({
            heading: `🎶 *Spotify: ${arg}*`,
            lines: items.map((r, i) => `${i + 1}. ${r.title}${r.artist ? ` — ${r.artist}` : ''}\n   ketik ${prefix}spotify ${r.url}`),
            rows: items.map((r) => ({
              title: trunc(r.title, 24), description: r.artist || '', id: `${prefix}spotify ${r.url}`,
            })),
            footer: 'Ketuk lagu untuk mengunduh MP3',
          });
          return '✅ Hasil Spotify terkirim.';
        });
      }
      if (command === 'spotplay') {
        if (!arg) return usage('abnormal heat');
        return job('Memutar Spotify', async () => {
          const [first] = await spotifySearch(net, arg);
          const d = await spotifyDownload(net, first.url);
          if (!d.downloadUrl) throw fail('Provider Spotify tidak memberikan tautan audio.');
          const size = await sendUrl(d.downloadUrl, { type: 'audio', seconds: d.duration });
          await card({
            title: '🎵 Spotify',
            lines: [d.title, d.author && `👤 ${d.author}`,
              fmtDuration(d.duration) && `⏱️ ${fmtDuration(d.duration)}`,
              fmtBytes(size) && `📦 ${fmtBytes(size)}`],
            thumbnailUrl: d.thumbnail,
            buttons: [
              { text: '🔎 Hasil lain', id: `${prefix}spotsearch ${arg}` },
              { text: '🔁 Putar lagi', id: `${prefix}spotplay ${arg}` },
            ],
          });
          return '✅ Spotify terkirim.';
        });
      }

      // ---------- TikTok photo / WallCraft ----------
      if (command === 'ttphoto') {
        if (pickNumber) {
          const item = loadPick('ttphoto')?.[pickNumber - 1];
          if (!item) return send(`❌ Pilihan tidak ada/kedaluwarsa. Cari lagi: ${prefix}ttphoto <kata>`);
          return job('Mengambil foto TikTok', async () => {
            await sendAlbumUrls(item.images, trunc(item.title || 'Foto TikTok', 300));
            if (item.music) await sendUrl(item.music, { type: 'audio' }).catch(() => {});
            return '✅ Foto TikTok terkirim.';
          });
        }
        if (!arg) return usage('nature');
        return job('Mencari foto TikTok', async () => {
          const items = await ttPhotoSearch(net, arg);
          savePick('ttphoto', items);
          await resultList({
            heading: `🖼️ *Foto TikTok: ${arg}*`,
            lines: items.map((r, i) => `${i + 1}. ${r.title || r.id}${r.author ? ` — ${r.author}` : ''} (${r.images.length} foto)\n   ketik ${prefix}ttphoto ${i + 1}`),
            rows: items.map((r, i) => ({
              title: trunc(r.title || r.id, 24),
              description: [r.author, `${r.images.length} foto`].filter(Boolean).join(' • '),
              id: `${prefix}ttphoto ${i + 1}`,
            })),
          });
          return '✅ Hasil foto TikTok terkirim.';
        });
      }
      if (command === 'wallcraft') {
        if (pickNumber) {
          const item = loadPick('wallcraft')?.[pickNumber - 1];
          if (!item) return send(`❌ Pilihan tidak ada/kedaluwarsa. Cari lagi: ${prefix}wallcraft <kata>`);
          return job('Mengambil wallpaper', async () => {
            await sendUrl(item.url, { type: 'image', caption: item.description || undefined });
            return '✅ Wallpaper terkirim.';
          });
        }
        if (!arg) return usage('nature');
        return job('Mencari wallpaper WallCraft', async () => {
          const items = await wallcraftSearch(net, arg);
          savePick('wallcraft', items);
          await resultList({
            heading: `🖼️ *WallCraft: ${arg}*`,
            lines: items.map((r, i) => `${i + 1}. ${r.id}${r.tags.length ? ` — ${r.tags.join(', ')}` : ''}\n   ketik ${prefix}wallcraft ${i + 1}`),
            rows: items.map((r, i) => ({
              title: trunc(r.tags[0] || r.id, 24), description: r.tags.join(', '),
              id: `${prefix}wallcraft ${i + 1}`,
            })),
          });
          return '✅ Hasil WallCraft terkirim.';
        });
      }

      // ---------- Sticker pack / Sticker.ly ----------
      async function sendStickers(urls, label, progress) {
        const items = urls.slice(0, 10);
        let sent = 0;
        for (const [i, url] of items.entries()) {
          await progress?.update(`⏳ ${label} ${i + 1}/${items.length}…`);
          const spool = await net.spool(url, { maxBytes: 2 * 1048576, timeoutMs: 30_000 });
          let outPath = spool.path; let converted = null;
          try {
            if (!/webp/i.test(spool.contentType || url)) {
              converted = net.tmpPath('.webp');
              await new Bun.Image(await Bun.file(spool.path).arrayBuffer())
                .resize(512, 512).webp().write(converted);
              outPath = converted;
            }
            await ui.sendMedia(client, jid, { type: 'sticker', media: outPath, mimetype: 'image/webp' });
            sent += 1;
          } finally {
            spool.cleanup();
            if (converted) rmSync(converted, { force: true });
          }
        }
        return sent;
      }
      if (command === 'stickerpack' || command === 'stickerly') {
        const label = command === 'stickerpack' ? 'Sticker pack' : 'Sticker.ly';
        if (pickNumber) {
          const item = loadPick(command)?.[pickNumber - 1];
          if (!item) return send(`❌ Pilihan tidak ada/kedaluwarsa. Cari lagi: ${prefix}${command} <kata>`);
          return job(`Mengambil ${label}`, async (p) => {
            const urls = command === 'stickerpack'
              ? (await stickerPackDetail(net, item.slug)).images : item.images;
            const sent = await sendStickers(urls, label, p);
            return `✅ ${sent} sticker terkirim${urls.length > sent ? ` (dari ${urls.length}, maks 10 per perintah)` : ''}.`;
          });
        }
        if (!arg) return usage('cat');
        return job(`Mencari ${label}`, async () => {
          const items = command === 'stickerpack'
            ? await stickerPackSearch(net, arg) : await stickerlySearch(net, arg);
          savePick(command, items);
          await resultList({
            heading: `📦 *${label}: ${arg}*`,
            lines: items.map((r, i) => `${i + 1}. ${r.title || r.name}${r.author ? ` — ${r.author}` : ''}\n   ketik ${prefix}${command} ${i + 1}`),
            rows: items.map((r, i) => ({
              title: trunc(r.title || r.name, 24), description: r.author || '',
              id: `${prefix}${command} ${i + 1}`,
            })),
            footer: 'Ketuk pack untuk mengirim stickernya',
          });
          return `✅ Hasil ${label} terkirim.`;
        });
      }

      // ---------- Pinterest explore ----------
      const pinList = async (heading, pins) => resultList({
        heading,
        lines: pins.map((pin, i) => `${i + 1}. *${pin.title || 'Tanpa judul'}* (${pin.kind})`
          + `${pin.pinner?.username ? `\n   @${pin.pinner.username}${pin.saves ? ` • ${pin.saves.toLocaleString('id-ID')} saves` : ''}` : ''}`
          + `\n   ketik ${prefix}pin ${pin.id}`),
        rows: pins.map((pin) => ({
          title: trunc(pin.title || 'Tanpa judul', 24),
          description: [pin.kind, pin.pinner?.username && `@${pin.pinner.username}`,
            pin.saves && `${pin.saves} saves`].filter(Boolean).join(' • '),
          id: `${prefix}pin ${pin.id}`,
        })),
        footer: 'Ketuk pin untuk mengunduhnya',
      });
      if (['pinimg', 'pinvid', 'pingif'].includes(command)) {
        const limitMatch = arg.match(/--jumlah[=\s](\d+)/);
        const query = arg.replace(/--jumlah[=\s]\d+/, '').trim();
        if (!query) return usage('fern x stark --jumlah 5');
        const label = { pinimg: 'gambar', pinvid: 'video', pingif: 'GIF' }[command];
        return job(`Mencari ${label} Pinterest`, async () => {
          const limit = Math.min(20, Math.max(1, Number(limitMatch?.[1]) || 10));
          const pins = command === 'pinvid' ? await pinSearchVideos(net, query, limit)
            : command === 'pingif' ? await pinSearchGifs(net, query, limit)
              : await pinSearch(net, query, limit);
          if (!pins.length) throw fail(`Tidak ada ${label} Pinterest untuk "${query}".`);
          await pinList(`📌 *Pinterest ${label}: ${query}*`, pins);
          return '✅ Hasil Pinterest terkirim.';
        });
      }
      if (command === 'pinstalk') {
        if (!tokens[0]) return usage('pinterest');
        return job('Mengambil akun Pinterest', async () => {
          const user = await pinStalk(net, tokens[0]);
          await card({
            title: `📌 ${user.fullName || user.username}`,
            lines: [`@${user.username}`, user.about,
              `👥 ${(user.followers ?? 0).toLocaleString('id-ID')} followers • ${(user.following ?? 0).toLocaleString('id-ID')} following`,
              `📌 ${(user.pinCount ?? 0).toLocaleString('id-ID')} pin • ${(user.boardCount ?? 0).toLocaleString('id-ID')} board`,
              user.website && `🌐 ${user.website}`, user.url,
              ...(user.boards.length ? ['', '*Board:*',
                ...user.boards.slice(0, 10).map((b, i) => `${i + 1}. ${b.name} (${b.pinCount ?? '-'} pin)\n   ketik ${prefix}pinboard ${b.id} ${b.url}`)] : [])],
            thumbnailUrl: user.avatar,
            buttons: user.boards[0] ? [{
              text: '📋 Board pertama', id: `${prefix}pinboard ${user.boards[0].id} ${user.boards[0].url}`,
            }] : [],
          });
          if (user.pins.length) await pinList(`📌 *Pin terbaru @${user.username}*`, user.pins);
          return '✅ Akun Pinterest terkirim.';
        });
      }
      if (command === 'pinboard') {
        const [boardId, boardUrl] = tokens;
        if (!boardId || !boardUrl) return usage(`<id board> /username/nama-board/ (dari ${prefix}pinstalk)`);
        return job('Membaca board Pinterest', async () => {
          const pins = await pinBoard(net, boardId, boardUrl, 20);
          if (!pins.length) throw fail('Board ini kosong atau tidak publik.');
          await pinList('📌 *Isi board Pinterest*', pins);
          return '✅ Board terkirim.';
        });
      }
      if (command === 'pinmirip') {
        if (!tokens[0]) return usage('https://www.pinterest.com/pin/543387511310747191/');
        return job('Mencari pin serupa', async () => {
          const pins = await pinSimilar(net, tokens[0], 20);
          if (!pins.length) throw fail('Tidak ada pin serupa yang ditemukan.');
          await pinList('📌 *Pin serupa (visual search)*', pins);
          return '✅ Pin serupa terkirim.';
        });
      }

      // ---------- YouTube play/search ----------
      if (command === 'ytsearch') {
        if (!arg) return usage('abnormal heat');
        return job('Mencari YouTube', async () => {
          const items = await ytSearch(net, arg, 10);
          const body = [`🎥 *YouTube: ${arg}*`, '',
            ...items.map((r, i) => `${i + 1}. ${r.title}`
              + `\n   ${[r.author, fmtDuration(r.duration), r.views && `${r.views.toLocaleString('id-ID')} views`, r.ago].filter(Boolean).join(' • ')}`
              + `\n   🎬 ketik ${prefix}ytmp4 ${r.url} • 🎵 ketik ${prefix}ytmp3 ${r.url}`)].join('\n');
          await ui.sendList(client, jid, {
            text: body, footer: 'Ketuk hasil untuk mengunduh', buttonTitle: 'Pilih hasil',
            sections: [
              {
                title: '🎬 Video MP4',
                rows: items.map((r) => ({
                  title: trunc(r.title, 24),
                  description: [r.author, fmtDuration(r.duration)].filter(Boolean).join(' • '),
                  id: `${prefix}ytmp4 ${r.url}`,
                })),
              },
              {
                title: '🎵 Audio MP3',
                rows: items.map((r) => ({
                  title: trunc(r.title, 24),
                  description: [r.author, fmtDuration(r.duration)].filter(Boolean).join(' • '),
                  id: `${prefix}ytmp3 ${r.url}`,
                })),
              },
            ],
          }).catch(() => send(body));
          return '✅ Hasil YouTube terkirim.';
        });
      }
      if (command === 'play' || command === 'playvideo') {
        if (!arg) return usage(command === 'play' ? 'abnormal heat' : 'mayonaka');
        const asVideo = command === 'playvideo';
        return job(`Mencari & memutar YouTube ${asVideo ? 'video' : 'audio'}`, async (p) => {
          const [first] = await ytSearch(net, arg, 5);
          if (first.duration > 1440) {
            throw fail(`Video teratas "${first.title}" berdurasi ${fmtDuration(first.duration)} (maks 24 menit). `
              + `Pilih lain: ${prefix}ytsearch ${arg}`);
          }
          const d = await ytDownload(net, first.url, asVideo ? 'mp4' : 'mp3',
            (stage) => { p?.update(`⏳ YouTube: ${stage}…`); });
          const size = await sendUrl(d.downloadUrl, {
            type: asVideo ? 'video' : 'audio', caption: trunc(first.title, 300),
          });
          await card({
            title: asVideo ? '🎬 YouTube video' : '🎵 YouTube audio',
            lines: [first.title, first.author && `👤 ${first.author}`,
              fmtDuration(first.duration) && `⏱️ ${fmtDuration(first.duration)}`,
              fmtBytes(size) && `📦 ${fmtBytes(size)}`],
            thumbnailUrl: first.thumbnail,
            buttons: [
              { text: '🎵 MP3', id: `${prefix}ytmp3 ${first.url}` },
              { text: '🎬 MP4', id: `${prefix}ytmp4 ${first.url}` },
              { text: '🔎 Hasil lain', id: `${prefix}ytsearch ${arg}` },
            ],
          });
          return '✅ YouTube terkirim.';
        });
      }

      // ---------- Loker Pintarnya ----------
      if (command === 'loker') {
        const salary = (j) => {
          const fmt = (n) => (n ? `Rp${n.toLocaleString('id-ID')}` : null);
          return [fmt(j.minSalary), fmt(j.maxSalary)].filter(Boolean).join(' – ') || null;
        };
        const jobLines = (jobs) => jobs.map((j, i) => `${i + 1}. *${j.title}*${j.urgent ? ' 🔥' : ''}`
          + `\n   ${[j.employer, j.city || j.province, salary(j)].filter(Boolean).join(' • ')}`
          + `\n   ${[j.employments.join('/'), j.workType, j.minEducation,
            j.vacancies && `${j.vacancies} lowongan`].filter(Boolean).join(' • ')}`
          + `\n   ID ${j.id} • serupa: ketik ${prefix}loker serupa ${j.id}`);
        const sendJobs = async (jobs, heading, footerLines = []) => {
          const body = [heading, '', ...jobLines(jobs),
            ...(footerLines.length ? ['', ...footerLines] : [])].join('\n');
          await ui.sendList(client, jid, {
            text: body, footer: 'Ketuk lowongan untuk yang serupa',
            buttonTitle: 'Pilih lowongan',
            sections: [{
              title: '💼 Lowongan',
              rows: jobs.slice(0, 10).map((j) => ({
                title: trunc(j.title, 24),
                description: [j.employer, j.city, salary(j)].filter(Boolean).join(' • '),
                id: `${prefix}loker serupa ${j.id}`,
              })),
            }],
          }).catch(() => send(body));
        };
        const menu = () => send([
          '💼 *Pintarnya — Cari Lowongan Kerja* (mode tamu, tanpa login)',
          '',
          `${prefix}loker <kata kunci> [filter]`,
          `Contoh: ${prefix}loker kasir --kota "jakarta pusat" --gaji 5jt`,
          `Contoh: ${prefix}loker admin --wfh --tanpa-pengalaman`,
          'Filter: --kota <nama>, --kategori <nama>, --gaji <5jt|5000000>, --wfh, --tanpa-pengalaman, --halaman <n>.',
          `${prefix}loker kategori — daftar kategori`,
          `${prefix}loker kota [nama] — daftar/cari kota`,
          `${prefix}loker serupa <id> — lowongan serupa`,
          '',
          'ℹ️ Login akun Pintarnya (cookie) belum diport ke lite; pencarian tamu tetap bisa.',
        ].join('\n'));

        const sub = (tokens[0] || '').toLowerCase();
        if (!arg || ['bantuan', 'help', 'menu'].includes(sub)) return menu();
        if (['login', 'akun', 'status', 'logout'].includes(sub)) {
          return send('ℹ️ Akun Pintarnya belum diport ke lite (butuh penyimpanan sesi terenkripsi). '
            + `Pencarian tamu tetap bisa: ${prefix}loker kasir`);
        }
        if (sub === 'kategori') {
          return job('Mengambil kategori loker', async () => {
            const cats = await lokerCategories(net);
            await send(['💼 *Kategori Pintarnya*', '',
              ...cats.slice(0, 40).map((c, i) => `${i + 1}. ${c.name}\n   ketik ${prefix}loker --kategori "${c.name}"`)].join('\n'));
            return '✅ Kategori terkirim.';
          });
        }
        if (sub === 'kota') {
          const name = tokens.slice(1).join(' ').toLowerCase();
          return job('Mengambil kota loker', async () => {
            const places = await lokerLocations(net);
            const shown = (name ? places.filter((p) => p.name.toLowerCase().includes(name)) : places).slice(0, 30);
            if (!shown.length) throw fail(`Kota "${name}" tidak ketemu. Lihat semua: ${prefix}loker kota`);
            await send(['💼 *Kota/provinsi Pintarnya*', '',
              ...shown.map((p, i) => `${i + 1}. ${p.name}${p.type ? ` (${p.type})` : ''}\n   ketik ${prefix}loker --kota "${p.name}"`)].join('\n'));
            return '✅ Kota terkirim.';
          });
        }
        if (sub === 'serupa') {
          if (!tokens[1]) return usage('serupa 12345');
          return job('Mencari lowongan serupa', async () => {
            const jobs = await lokerSimilar(net, tokens[1]);
            if (!jobs.length) throw fail('Tidak ada lowongan serupa untuk ID itu.');
            await sendJobs(jobs.slice(0, 10), '💼 *Lowongan serupa*');
            return '✅ Lowongan serupa terkirim.';
          });
        }
        // Pencarian + filter sederhana (nilai multi-kata pakai tanda kutip).
        const parsed = { query: '', page: 1, filters: {} };
        const words = arg.match(/"([^"]+)"|\S+/g)?.map((w) => w.replace(/^"|"$/g, '')) || [];
        const keywords = [];
        for (let i = 0; i < words.length; i += 1) {
          const w = words[i];
          if (w === '--wfh') parsed.filters.type_of_work = 2; // fallback terdokumentasi sumber
          else if (w === '--tanpa-pengalaman') parsed.filters.filter_no_experience = true;
          else if (w === '--halaman' || w === '--page') parsed.page = Number(words[++i]) || 1;
          else if (w === '--gaji') {
            const raw = String(words[++i] || '').toLowerCase().replace(/\./g, '');
            const m = raw.match(/^([\d,]+)(jt|juta|rb|ribu)?$/);
            if (!m) throw fail('Nilai --gaji tidak valid. Contoh: --gaji 5jt atau --gaji 5000000.');
            parsed.filters.min_salary = Math.round(Number(m[1].replace(',', '.'))
              * (m[2]?.startsWith('j') ? 1e6 : m[2] ? 1e3 : 1));
          } else if (w === '--kota') parsed.city = words[++i];
          else if (w === '--kategori') parsed.category = words[++i];
          else if (w.startsWith('--')) {
            throw fail(`Filter "${w}" belum didukung lite. Tersedia: --kota, --kategori, --gaji, --wfh, --tanpa-pengalaman, --halaman.`);
          } else keywords.push(w);
        }
        parsed.query = keywords.join(' ').trim();
        if (!parsed.query && !Object.keys(parsed.filters).length && !parsed.city && !parsed.category) return menu();
        return job('Mencari lowongan Pintarnya', async () => {
          if (parsed.city) {
            const places = await lokerLocations(net);
            const place = places.find((p) => p.name.toLowerCase() === parsed.city.toLowerCase())
              || places.find((p) => p.name.toLowerCase().includes(parsed.city.toLowerCase()));
            if (!place) throw fail(`Kota "${parsed.city}" tidak ketemu. Lihat daftar: ${prefix}loker kota ${parsed.city}`);
            if (/prov/i.test(place.type || '')) parsed.filters.province_id = place.id;
            else parsed.filters.city_id = place.id;
          }
          if (parsed.category) {
            const cats = await lokerCategories(net);
            const cat = cats.find((c) => c.name.toLowerCase() === parsed.category.toLowerCase())
              || cats.find((c) => c.name.toLowerCase().includes(parsed.category.toLowerCase()));
            if (!cat) throw fail(`Kategori "${parsed.category}" tidak ketemu. Lihat daftar: ${prefix}loker kategori`);
            parsed.filters.job_category = cat.id;
          }
          const result = await lokerSearch(net, parsed);
          if (!result.items.length) {
            throw fail(`Tidak ada lowongan${parsed.query ? ` untuk "${parsed.query}"` : ''}`
              + `${parsed.page > 1 ? ` di halaman ${parsed.page}` : ''}. `
              + `Coba kata kunci lebih umum atau ${prefix}loker kategori`);
          }
          const footer = [`📄 Halaman ${result.page}${result.totalPage ? ` dari ${result.totalPage}` : ''}`
            + `${result.totalData ? ` • ${result.totalData.toLocaleString('id-ID')} lowongan` : ''}`];
          if (result.totalPage && result.page < result.totalPage) {
            footer.push(`Halaman berikutnya: ${prefix}loker ${parsed.query} --halaman ${result.page + 1}`.trim());
          }
          await sendJobs(result.items,
            `💼 *Lowongan Pintarnya${parsed.query ? ` — "${parsed.query}"` : ''}*`, footer);
          return '✅ Lowongan terkirim.';
        });
      }
    } catch (e) {
      await send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
