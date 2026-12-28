// commands: rental, rent
// description: info sewa bot ke grup
import { clearAfk, me } from '../../lib/core/user-shared.js';
const RENTAL_PACKAGES = [['7 hari', 'Rp 10.000'], ['14 hari', 'Rp 20.000'], ['28 hari', 'Rp 25.000']];

export default {
  commands: ['rental', 'rent'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri,
    // persis preamble run() user.js lama).
    await clearAfk(ctx, id).catch(() => {});

    if (command === 'rental' || command === 'rent') {
      const body = [
        '🏡 *RENTAL — sewa bot ke grup*',
        ...RENTAL_PACKAGES.map(([d, p]) => `• ${d}: ${p}`),
        'Harga konfirmasi ke owner sebelum bayar (bisa berubah).',
        `Order: ${prefix}owner • Premium pribadi: ${prefix}premium`,
      ].join('\n');
      if (ui.sendButtons) {
        await ui.sendButtons(client, jid, {
          text: body, footer: 'roccky-lite',
          buttons: [
            { text: '👑 Owner', id: `${prefix}owner` },
            { text: '⭐ Premium', id: `${prefix}premium` },
          ],
        });
      } else await send(body);
      return;
    }
  },
};
