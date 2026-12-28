// commands: +cmdstic, -cmdstic
// description: command dari sticker (partner)
import { manageGate } from '../../lib/core/manage-shared.js';

const OWNER_ONLY = new Set([]);

export default {
  commands: ['+cmdstic', '-cmdstic'],
  category: 'owner',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await manageGate(ctx, send, OWNER_ONLY)) return;

    // --- partner: command dari sticker -------------------------------------
    if (command === '+cmdstic' || command === '-cmdstic') {
      const stored = { ...(await ctx.db.settings.get('stickerCommands', {})) };
      if (command === '+cmdstic' && arg.toLowerCase() === 'list') {
        const entries = Object.entries(stored);
        await send(entries.length
          ? `🩹 *Sticker command* (${entries.length})\n${entries.map(([, v], i) => `${i + 1}. ${v}`).join('\n')}`
          : 'Belum ada sticker command tersimpan.');
        return;
      }
      const { quoted } = ctx.quotedMessage();
      const sticker = ctx.unwrapMessage(quoted).stickerMessage;
      if (!sticker?.fileSha256) {
        await send(`Reply sticker dengan ${prefix}${command}${command === '+cmdstic' ? ` ${prefix}menu` : ''}`);
        return;
      }
      const hash = Buffer.from(sticker.fileSha256).toString('base64');
      if (command === '-cmdstic') {
        if (!(hash in stored)) { await send('❌ Sticker itu tidak punya command tersimpan.'); return; }
        delete stored[hash];
        await ctx.db.settings.set('stickerCommands', stored);
        await send('✅ Sticker command dihapus.');
        return;
      }
      const body = arg;
      const cmdName = body.startsWith(prefix)
        ? body.slice(prefix.length).split(/\s+/)[0].toLowerCase() : '';
      if (!cmdName || !ctx.registry.has(cmdName)) {
        await send(`Pakai: reply sticker dengan ${prefix}+cmdstic ${prefix}<command yang ada>, contoh ${prefix}+cmdstic ${prefix}ping`);
        return;
      }
      stored[hash] = body.slice(0, 200);
      await ctx.db.settings.set('stickerCommands', stored);
      await send(`✅ Sticker command disimpan: sticker ini → ${body}\nCatatan: trigger otomatis butuh host meneruskan pesan sticker ke plugin (sekarang pesan tanpa teks dibuang sebelum hook), jadi belum jalan sampai integrasi host.`);
      return;
    }
  },
};
