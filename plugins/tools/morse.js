// commands: morse, dmorse
// description: encode/decode morse lokal
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
import { decodeMorse, encodeMorse } from '../../lib/net/scrapers/tools.js';

export default {
  commands: ['morse', 'dmorse'],
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const quotedText = ctx.event?.message?.extendedTextMessage?.contextInfo
      ?.quotedMessage?.conversation || '';
    const input = arg || quotedText;
    if (!input) {
      await send(command === 'morse'
        ? `Pakai: ${prefix}morse halo dunia`
        : `Pakai: ${prefix}dmorse •••• •–•• –––`);
      return;
    }
    await send(command === 'morse' ? encodeMorse(input.slice(0, 500)) : decodeMorse(input.slice(0, 2000)));
    return;
  },
};
