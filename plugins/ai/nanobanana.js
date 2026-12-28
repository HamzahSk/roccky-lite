// commands: nanobanana
// description: edit gambar AI nano-banana
import { rmSync, writeFileSync } from 'node:fs';
import { sendApiMedia } from '../../lib/net/apis.js';
import { uploadImageForProvider, editNanoBanana } from '../../lib/net/scrapers/ai.js';
import {
  clean, startProgress, inputMedia, mediaExt,
  downloadMediaBuffer as downloadMedia,
} from '../../lib/core/ai-shared.js';

export default {
  commands: ['nanobanana'],
  category: 'ai',
  async run(ctx) {
    const { client, jid, command, text, net, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();

    // --- Nano Banana (edit gambar) ---
    if (command === 'nanobanana') {
      let prompt = arg;
      let imageUrl = null;
      const urlMatch = arg.match(/^(https?:\/\/\S+)\s*\|\s*(.+)$/s);
      if (urlMatch) { imageUrl = urlMatch[1]; prompt = urlMatch[2].trim(); }
      const media = imageUrl ? null : inputMedia(ctx);
      if (!imageUrl && media?.key !== 'imageMessage' && media?.key !== 'stickerMessage') {
        await send(`💭 Kirim/reply gambar dengan caption ${prefix}nanobanana <prompt>, atau ${prefix}nanobanana <url gambar> | <prompt>\nContoh: ${prefix}nanobanana add eye glasses!`);
        return;
      }
      if (!prompt) {
        await send(`👉🏻 Contoh: reply gambar dengan ${prefix}nanobanana add eye glasses!`);
        return;
      }
      const progress = await startProgress(ctx, '🍌 Mengedit gambar (nano-banana)…');
      let uploadNote = '';
      try {
        if (!imageUrl) {
          const ext = mediaExt(media) || 'jpg';
          const data = await downloadMedia(ctx, media, 5 * 1048576);
          if (!data.length) throw new Error('gambar gagal diunduh dari WhatsApp');
          await progress.update('📤 Mengunggah gambar…');
          const uploaded = await uploadImageForProvider(data,
            clean(media.node.mimetype).split(';')[0] || 'image/jpeg', ext);
          imageUrl = uploaded.url;
          uploadNote = `\n_(gambar diunggah sementara ke ${uploaded.host} untuk diproses)_`;
        }
        await progress.update('🍌 Memproses edit…');
        const result = await editNanoBanana(net, imageUrl, prompt.slice(0, 1000),
          { maxBytes: ctx.config?.mediaMaxBytes });
        const caption = `🍌 *nano-banana*\n${prompt.slice(0, 300)}${uploadNote}`;
        if (result.url) {
          await sendApiMedia(ctx, result.url, { type: 'image', caption });
        } else {
          const path = net.tmpPath('.img');
          try {
            writeFileSync(path, result.bytes);
            await ui.sendMedia(client, jid, {
              type: 'image', media: path,
              mimetype: result.contentType.split(';')[0] || 'image/jpeg', caption,
            });
          } finally { rmSync(path, { force: true }); }
        }
        await ui.sendCard(client, jid, {
          title: '🍌 nano-banana',
          body: `Prompt: ${prompt.slice(0, 300)}\n\nEdit lagi: reply gambar dengan ${prefix}nanobanana <prompt>`,
          footer: 'roccky-lite • AI image edit',
          buttons: [{ text: '🧠 Mindgrasp', id: `${prefix}mindgrasp` }],
        });
        await progress.done('✅ Edit selesai');
      } catch (error) {
        await progress.done('❌ Nano-banana gagal');
        await send(`❌ ${String(error.message || error).slice(0, 300)}`);
      }
      return;
    }
  },
};
