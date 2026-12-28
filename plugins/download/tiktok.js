// commands: tiktok, tikwm, ttmp3, ttvn
// description: download TikTok video tanpa/dengan WM, MP3, voice note
import { tiktok } from '../../lib/net/scrapers/download/social.js';
import { downloadContext, trunc, fail } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['tiktok', 'tikwm', 'ttmp3', 'ttvn'],
  category: 'download',
  async run(ctx) {
    const { command, net, prefix } = ctx;
    const h = downloadContext(ctx);
    const { send, sendUrl, sendMediaList, card, infoLines, usage, job, input } = h;
    try {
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
    } catch (e) {
      await send(`❌ ${e.message || 'Download gagal.'}`);
    }
  },
};
