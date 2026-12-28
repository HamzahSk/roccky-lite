// commands: animagine, cartoony, dreamshaper, newreality
// description: gambar AI (animagine/cartoony/dreamshaper/newreality)
import { sendApiMedia } from '../../lib/net/apis.js';
import { generateImage } from '../../lib/net/scrapers/ai.js';
import { startProgress } from '../../lib/core/ai-shared.js';

const IMAGE_COMMANDS = ['animagine', 'cartoony', 'dreamshaper', 'newreality'];

export default {
  commands: ['animagine', 'cartoony', 'dreamshaper', 'newreality'],
  category: 'ai',
  async run(ctx) {
    const { client, jid, command, text, net, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();

    // --- gambar AI (nekolabs) ---
    if (IMAGE_COMMANDS.includes(command)) {
      if (!arg) { await send(`👉🏻 Contoh: ${prefix}${command} cat eat banana`); return; }
      const progress = await startProgress(ctx, `🎨 Membuat gambar (${command})…`);
      try {
        const result = await generateImage(net, command, arg.slice(0, 1000));
        await progress.update('📤 Mengirim gambar…');
        const caption = `🎨 *${command}*\n${arg.slice(0, 300)}`;
        if (result.url) {
          await sendApiMedia(ctx, result.url, { type: 'image', caption });
        } else {
          try {
            await ui.sendMedia(client, jid, {
              type: 'image', media: result.spool.path,
              mimetype: result.spool.contentType || 'image/jpeg', caption,
            });
          } finally { result.spool.cleanup(); }
        }
        await ui.sendCard(client, jid, {
          title: `🎨 ${command}`,
          body: `Prompt: ${arg.slice(0, 300)}\n\nBuat lagi: ${prefix}${command} ${arg.slice(0, 200)}\nTool belajar: ${prefix}mindgrasp`,
          footer: 'roccky-lite • AI image',
          buttons: [
            { text: '🔁 Buat lagi', id: `${prefix}${command} ${arg.slice(0, 180)}` },
            { text: '🧠 Mindgrasp', id: `${prefix}mindgrasp` },
          ],
        });
        await progress.done('✅ Gambar selesai');
      } catch (error) {
        await progress.done('❌ Gambar gagal');
        await send(`❌ ${String(error.message || error).slice(0, 300)}`);
      }
      return;
    }
  },
};
