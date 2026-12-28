// commands: cekwa, cekstatus
// description: cek nomor terdaftar WA + status/about
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
import { clean, targetNumber } from '../../lib/core/tools-shared.js';

export default {
  commands: ['cekwa', 'cekstatus'],
  async run(ctx) {
    const { client, jid, command, text, net, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const number = targetNumber(ctx);
    if (!number) {
      await send(`Pakai: ${prefix}${command} 6281234567890 (atau mention/reply user)`);
      return;
    }
    if (command === 'cekstatus' && ctx.config.owner && number === ctx.config.owner) {
      await send('❌ Status owner tidak bisa dicek.');
      return;
    }
    const targetJid = `${number}@s.whatsapp.net`;
    if (command === 'cekstatus') {
      if (typeof client.profile?.getStatus !== 'function') {
        await send('❌ Fitur cek status tidak tersedia di client ini.');
        return;
      }
      const { status } = await client.profile.getStatus(targetJid);
      await send(status
        ? `💭 *About @${number}*\n${clean(status, 500)}`
        : `❌ @${number} tidak memasang status/about (atau privasinya tertutup).`,
      { mentions: [targetJid] });
      return;
    }
    // zapo tidak punya onWhatsApp typed: usync contact via lowlevel
    // (bentuk sama dengan Baileys onWhatsApp; contact type in/out).
    if (typeof client.lowlevel?.query !== 'function') {
      await send('❌ Fitur cek WA tidak tersedia di client ini.');
      return;
    }
    const result = await client.lowlevel.query({
      tag: 'iq',
      attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'usync' },
      content: [{
        tag: 'usync',
        attrs: {
          sid: String(Date.now()), index: '0', last: 'true',
          mode: 'query', context: 'interactive',
        },
        content: [
          { tag: 'query', attrs: {}, content: [{ tag: 'contact', attrs: {} }] },
          { tag: 'list', attrs: {}, content: [{ tag: 'user', attrs: { jid: targetJid } }] },
        ],
      }],
    }, 15_000);
    const find = (node, tag) => (Array.isArray(node?.content)
      ? node.content.find((c) => c.tag === tag) : null);
    const user = find(find(find(result, 'usync'), 'list'), 'user');
    const contact = find(user, 'contact');
    if (!contact) throw new Error('server tidak mengembalikan hasil cek WA');
    const exists = contact.attrs?.type !== 'out' && !find(contact, 'error');
    await send(`📱 *CEK WA*\nNomor: ${number}\nStatus: ${exists ? '✅ Terdaftar di WhatsApp' : '❌ Belum terdaftar di WhatsApp'}`);
    return;
  },
};
