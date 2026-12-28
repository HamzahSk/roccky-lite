// commands: premium, prem
// description: info paket premium
import { clearAfk, me } from '../../lib/core/user-shared.js';
const PREMIUM_PACKAGES = ['7 hari', '30 hari', '90 hari', 'Permanen'];

export default {
  commands: ['premium', 'prem'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri,
    // persis preamble run() user.js lama).
    await clearAfk(ctx, id).catch(() => {});

    if (command === 'premium' || command === 'prem') {
      const info = await ctx.db.settings.get('premInfo', '');
      const body = [
        '⭐ *PREMIUM roccky-lite*',
        `Paket: ${PREMIUM_PACKAGES.join(' • ')}`,
        info || 'Harga tiap paket tanya langsung ke owner ya (belum diatur di bot).',
        'Keuntungan: jatah limit jauh lebih besar, fitur premium, prioritas antrean.',
        `Beli: ${prefix}buyprem (pilih paket → chat owner → diaktifkan manual) • Sewa grup: ${prefix}rental`,
      ].join('\n');
      if (ui.sendButtons) {
        await ui.sendButtons(client, jid, {
          text: body, footer: 'roccky-lite',
          buttons: [
            { text: '⭐ Beli premium', id: `${prefix}buyprem` },
            { text: '👑 Owner', id: `${prefix}owner` },
            { text: '🏡 Rental', id: `${prefix}rental` },
          ],
        });
      } else await send(body);
      return;
    }
  },
};
