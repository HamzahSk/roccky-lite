// commands: add
// description: tambah anggota grup (admin)
import { adminPreamble, memberAction } from '../../lib/core/group-moderation.js';

export default {
  commands: ['add'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    await memberAction(ctx, send, command);
  },
};
