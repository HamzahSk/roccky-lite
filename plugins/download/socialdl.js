// commands: socialdl
// description: downloader universal FB/IG/X/Pinterest/Reddit/TikTok/Douyin/YouTube
import { detectPlatform } from '../../lib/net/scrapers/download/social.js';
import { downloadContext } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['socialdl'],
  category: 'download',
  async run(ctx) {
    const { prefix } = ctx;
    const h = downloadContext(ctx);
    const { send, input, opts } = h;
    try {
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
    } catch (e) {
      await send(`❌ ${e.message || 'Download gagal.'}`);
    }
  },
};
