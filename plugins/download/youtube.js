// commands: ytmp3, ytmp4, ytinfo, ytplaylist, ytmulti, ytformats, ytstatus
// description: download YouTube MP3/MP4, info, playlist, multi, format, status
import {
  ytDownload, ytInfo, ytPlaylist, ytHubHealth, ytId,
} from '../../lib/net/scrapers/download/youtube.js';
import { fmtClock } from '../../lib/core/format.js';
import { downloadContext, trunc, fail } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['ytmp3', 'ytmp4', 'ytinfo', 'ytplaylist', 'ytmulti', 'ytformats', 'ytstatus'],
  category: 'download',
  async run(ctx) {
    const { client, jid, command, net, ui, prefix } = ctx;
    const h = downloadContext(ctx);
    const { send, sendUrl, card, previewButtons, usage, job, input, tokens, opts } = h;
    try {
      if (command === 'ytmp3' || command === 'ytmp4') {
        const target = input || tokens.find((t) => ytId(t));
        if (!target) return usage('https://youtu.be/jNQXAC9IVRw',
          `🎵 ${prefix}ytmp3 <url> • 🎬 ${prefix}ytmp4 <url> (MP4 sampai 720p)`);
        if (opts.includes('list')) {
          return send('🎥 *Kualitas YouTube lite*\nMP3 128kbps dan MP4 sampai 720p (tergantung ketersediaan video).\n'
            + `Ketik ${prefix}ytmp3 ${target} atau ${prefix}ytmp4 ${target}`);
        }
        return job(`Mengonversi YouTube ${command === 'ytmp3' ? 'MP3' : 'MP4'}`, async (p) => {
          const format = command === 'ytmp3' ? 'mp3' : 'mp4';
          const d = await ytDownload(net, target, format,
            (stage) => { p?.update(`⏳ YouTube: ${stage}…`); });
          // Kartu tombol + preview link SATU pesan dikirim duluan
          // (thumbnail/judul/durasi, body metadata), baru medianya —
          // sama seperti .play. Tanpa daftar link manual.
          const fmtLabel = `${format.toUpperCase()}${format === 'mp4' ? ' ±720p' : ' 128kbps'}`;
          await previewButtons({
            title: d.title || 'YouTube',
            body: [fmtLabel, fmtClock(d.duration) && `⏱️ ${fmtClock(d.duration)}`]
              .filter(Boolean).join(' • '),
            lines: [
              `${format === 'mp3' ? '🎵' : '🎬'} *${trunc(d.title || 'YouTube', 200)}*`,
              `🎞️ ${fmtLabel}`,
              fmtClock(d.duration) && `⏱️ ${fmtClock(d.duration)}`,
            ],
            thumbnailUrl: d.thumbnail,
            sourceUrl: `https://www.youtube.com/watch?v=${d.id}`,
            mediaType: format === 'mp4' ? 2 : 1,
            buttons: [
              { text: '🎵 MP3', id: `${prefix}ytmp3 ${target}` },
              { text: '🎬 MP4', id: `${prefix}ytmp4 ${target}` },
            ],
            fallbackLine: `Tombol tidak tampil? Ketik ${prefix}ytmp3 / ${prefix}ytmp4 + link videonya.`,
          });
          await sendUrl(d.downloadUrl, {
            type: format === 'mp3' ? 'audio' : 'video',
            caption: trunc(d.title || 'YouTube', 300),
            seconds: d.duration || undefined,
          });
          return '✅ Terkirim.';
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
          + '🎵 MP3 128kbps — ' + `${prefix}ytmp3 <url>\n`
          + '🎬 MP4 sampai 720p — ' + `${prefix}ytmp4 <url>\n`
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
            + 'Jalur lite: real-y2mate -> y2-mate -> savefrom untuk MP3/MP4, yt-meta untuk playlist.\n'
            + `Format: ${prefix}ytformats`);
          return '✅ Status terkirim.';
        });
      }
    } catch (e) {
      await send(`❌ ${e.message || 'Download gagal.'}`);
    }
  },
};
