// commands: mute, unmute
// description: bot diam/aktif di grup (admin)
import { adminPreamble, toggleOn, setToggle } from '../../lib/core/group-moderation.js';

export default {
  commands: ['mute', 'unmute'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    if (command === 'mute' || command === 'unmute') {
      const on = command === 'mute';
      if (toggleOn(ctx, 'mute') === on) { await send(on ? '🔇 Bot sudah mute di grup ini.' : '🔊 Bot sudah aktif di grup ini.'); return; }
      setToggle(ctx, 'mute', on);
      await send(on
        ? '🔇 Bot mute di grup ini. Admin/owner tetap bisa command; ketik .unmute untuk mengaktifkan. (Command plugin lain butuh gate host agar ikut diam.)'
        : '🔊 Bot aktif lagi di grup ini.');
      return;
    }
  },
};
