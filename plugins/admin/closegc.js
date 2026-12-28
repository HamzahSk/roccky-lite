// commands: closegc, opengc
// description: tutup/buka grup (admin)
import { adminPreamble } from '../../lib/core/group-moderation.js';

export default {
  commands: ['closegc', 'opengc'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    if (command === 'closegc' || command === 'opengc') {
      await client.group.setSetting(jid, 'announcement', command === 'closegc');
      await send(command === 'closegc'
        ? '🔒 Grup ditutup: hanya admin yang bisa kirim pesan.'
        : '🔓 Grup dibuka: semua anggota bisa kirim pesan.');
      return;
    }
  },
};
