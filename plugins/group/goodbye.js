// commands: goodbye, left
// description: pesan perpisahan anggota keluar (on/off/set template; left = alias goodbye)
// Alias left dari roccky_bot = toggle Left Message (pesan anggota
// keluar), BUKAN leaveGroup; dinormalisasi ke key goodbye yang sama.
import { groupToggleCommand } from '../../lib/core/group-moderation.js';

export default {
  commands: ['goodbye', 'left'],
  category: 'group',
  async run(ctx) {
    const { client, jid } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    if (!jid.endsWith('@g.us')) { await send('Command ini khusus grup.'); return; }

    await groupToggleCommand(ctx, send, 'goodbye');
  },
};
