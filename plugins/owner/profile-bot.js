// commands: setpp, setname, setbio, setcover
// description: profil bot: foto/nama/bio/cover menu (owner saja)
// Port manage-bot.js roccky_bot (setpp/setname/setbio/setcover) ke
// zapo client.profile; cover lokal .auth/cover.jpg diprioritaskan
// menu di atas config.menuImage (flag state cover:local).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { imageJpegBytes } from '../../lib/core/group-moderation.js';

export default {
  commands: ['setpp', 'setname', 'setbio', 'setcover'],
  category: 'owner',
  async run(ctx) {
    const { client, jid, command, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    if (!ctx.isOwner) {
      await send(ctx.config.owner
        ? 'Command ini khusus owner.'
        : 'Owner belum diset (env OWNER_NUMBER) — command owner mati.');
      return;
    }
    const arg = String(ctx.text || '').trim();

    if (command === 'setname' || command === 'setbio') {
      const isName = command === 'setname';
      const max = isName ? 25 : 50;
      if (!arg) { await send(`Pakai: ${prefix}${command} <${isName ? 'nama bot' : 'bio bot'}, maks ${max} karakter>`); return; }
      if (arg.length > max) { await send(`❌ Maks ${max} karakter (sekarang ${arg.length}).`); return; }
      if (isName) await client.profile.setPushName(arg);
      else await client.profile.setStatus(arg);
      await send(isName ? `✅ Nama bot diganti: *${arg}*` : `✅ Bio bot diganti: ${arg}`);
      return;
    }

    if (command === 'setcover' && arg.toLowerCase() === 'off') {
      ctx.state.set('cover:local', false);
      await send('✅ Cover lokal dimatikan, menu kembali ke config.menuImage.');
      return;
    }
    // setpp / setcover: gambar quote atau caption command.
    const media = await ctx.downloadMedia({ maxBytes: 5 * 1048576 }).catch(() => null);
    if (!media || media.kind !== 'image') {
      media?.cleanup();
      await send(`Reply/kirim gambar dengan caption ${prefix}${command}`);
      return;
    }
    try {
      if (command === 'setpp') {
        await client.profile.setProfilePicture(await imageJpegBytes(ctx, media.path));
        await send('✅ Foto profil bot diganti.');
      } else {
        const home = ctx.host?.home;
        if (!home) { await send('❌ Folder home bot tidak diketahui, cover tidak bisa disimpan.'); return; }
        const bytes = await imageJpegBytes(ctx, media.path, 720);
        const dir = join(home, '.auth');
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'cover.jpg'), bytes);
        ctx.state.set('cover:local', true);
        await send(`✅ Cover menu diganti (lokal, di atas config.menuImage). Matikan: ${prefix}setcover off`);
      }
    } finally { media.cleanup(); }
  },
};
