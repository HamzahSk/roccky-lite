// commands: emojimix, emojito
// description: sticker emojimix + emojito (gif emoji)
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
import { sendProviderSticker } from '../../lib/core/tools-shared.js';

export default {
  commands: ['emojimix', 'emojito'],
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const args = arg.split(/\s+/).filter(Boolean);
    if (command === 'emojito') {
      if (!args[0]) { await send(`Pakai: ${prefix}emojito 😁`); return; }
      await sendProviderSticker(ctx, 'tools/emojigif', { emoji: args[0] });
      return;
    }
    if (command === 'emojimix') {
      const [emoji1, emoji2] = arg.split('+').map((s) => s.trim());
      if (!emoji1 || !emoji2) { await send(`Pakai: ${prefix}emojimix 😁+😆`); return; }
      await sendProviderSticker(ctx, 'tools/emojimix', { emoji1, emoji2 });
      return;
    }
  },
};
