// commands: credits, script, thanksto, sc
// description: credits/script/thanks
import { clearAfk, me } from '../../lib/core/user-shared.js';

export default {
  commands: ['credits', 'script', 'thanksto', 'sc'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri,
    // persis preamble run() user.js lama).
    await clearAfk(ctx, id).catch(() => {});

    if (['credits', 'script', 'thanksto', 'sc'].includes(command)) {
      const donate = await ctx.db.settings.get('donateUrl', '');
      await send([
        '👤 *CREDITS*',
        'itsliaaa — Project Maintainer & Creator (roccky_bot)',
        '',
        '🌐 *THIRD-PARTY SERVICES*',
        'rynn-k — Nekolabs API • elrayyxml — Nexray API • faa — Faa API',
        'LRCLIB • nekos.best • TikWM • Mindgrasp',
        '',
        '🧩 *SOURCE CODE*',
        'roccky-lite: https://github.com/HamzahSk/roccky-lite',
        'roccky_bot (asal fitur): https://github.com/HamzahSk/roccky_bot#readme',
        donate ? `\n💰 Donate: ${donate}` : null,
      ].filter(Boolean).join('\n'));
      return;
    }
  },
};
