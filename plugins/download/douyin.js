// commands: douyin, doump3, douvn
// description: download Douyin video/foto, MP3, voice note
import { douyin } from '../../lib/net/scrapers/download/social.js';
import { downloadContext, trunc, fail } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['douyin', 'doump3', 'douvn'],
  category: 'download',
  async run(ctx) {
    const { command, net, prefix } = ctx;
    const h = downloadContext(ctx);
    const { send, sendUrl, sendMediaList, card, infoLines, usage, job, input } = h;
    try {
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
    } catch (e) {
      await send(`❌ ${e.message || 'Download gagal.'}`);
    }
  },
};
