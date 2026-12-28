// commands: pinstalk
// description: lihat akun Pinterest + board + pin terbaru
import { pinStalk } from '../../lib/net/scrapers/explore.js';
import { exploreContext, pinList } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['pinstalk'],
  category: 'explore',
  async run(ctx) {
    const { net, prefix } = ctx;
    const h = exploreContext(ctx);
    const { send, card, job, tokens, usage } = h;
    try {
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
        if (user.pins.length) await pinList(ctx, h, `📌 *Pin terbaru @${user.username}*`, user.pins);
        return '✅ Akun Pinterest terkirim.';
      });
    } catch (e) {
      await send(`❌ ${e.message || 'Gagal.'}`);
    }
  },
};
