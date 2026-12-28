// commands: groupevent
// description: notifikasi event grup (on/off)
import { groupToggleCommand } from '../../lib/core/group-moderation.js';

export default {
  commands: ['groupevent'],
  category: 'group',
  async run(ctx) {
    const { client, jid, command, text, state, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    if (!jid.endsWith('@g.us')) { await send('Command ini khusus grup.'); return; }

    await groupToggleCommand(ctx, send, command);
  },
};
