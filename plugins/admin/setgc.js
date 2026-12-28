// commands: setgcdesc, setgcname, setgcpp
// description: ganti nama/deskripsi/foto grup (admin)
import { adminPreamble, imageJpegBytes } from '../../lib/core/group-moderation.js';

export default {
  commands: ['setgcdesc', 'setgcname', 'setgcpp'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    if (command === 'setgcname' || command === 'setgcdesc') {
      const isName = command === 'setgcname';
      if (!arg) { await send(`Pakai: ${prefix}${command} <${isName ? 'nama baru, maks 100' : 'deskripsi baru / hapus, maks 1000'}>`); return; }
      if (arg.length > (isName ? 100 : 1000)) { await send(`❌ Maks ${isName ? 100 : 1000} karakter.`); return; }
      if (isName) await client.group.setSubject(jid, arg);
      else await client.group.setDescription(jid, arg.toLowerCase() === 'hapus' ? null : arg);
      await send(isName ? `✅ Nama grup diganti: *${arg}*` : '✅ Deskripsi grup diperbarui.');
      return;
    }
    if (command === 'setgcpp') {
      const media = await ctx.downloadMedia({ maxBytes: 5 * 1048576 }).catch(() => null);
      if (!media || media.kind !== 'image') {
        media?.cleanup();
        await send(`Reply/kirim gambar dengan caption ${prefix}setgcpp`);
        return;
      }
      try {
        await client.profile.setProfilePicture(await imageJpegBytes(ctx, media.path), jid);
        await send('✅ Foto grup diganti.');
      } finally { media.cleanup(); }
      return;
    }
  },
};
