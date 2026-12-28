// commands: facebook, fbmp3, fbvn
// description: download Facebook video (360p/720p/list), audio, voice note
import { facebook } from '../../lib/net/scrapers/download/social.js';
import { downloadContext, trunc, fail } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['facebook', 'fbmp3', 'fbvn'],
  category: 'download',
  async run(ctx) {
    const { command, net, prefix } = ctx;
    const h = downloadContext(ctx);
    const { send, sendUrl, card, infoLines, usage, job, input, opts } = h;
    try {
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
    } catch (e) {
      await send(`❌ ${e.message || 'Download gagal.'}`);
    }
  },
};
