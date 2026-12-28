// commands: wiki
// description: ringkasan Wikipedia ID
// Pecahan tools.js lama (API publik via ctx.net, tanpa API key).
// Wikipedia 429 tanpa UA kontak, 200 dengan UA di bawah.
const enc = encodeURIComponent;
const WIKI_UA = 'roccky-lite/0.6 (+https://github.com/HamzahSk/roccky-lite; kontak via GitHub issues)';

export default {
  commands: ['wiki'],
  async run(ctx) {
    const { client, jid, text, net, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    if (!arg) { await send(`Pakai: ${prefix}wiki <topik>`); return; }
    let data;
    try {
      data = await net.fetchJson(
        `https://id.wikipedia.org/api/rest_v1/page/summary/${enc(arg.replace(/\s+/g, '_'))}`,
        { timeoutMs: 15_000, headers: { 'user-agent': WIKI_UA, accept: 'application/json' } });
    } catch (error) {
      if (/HTTP 404/.test(error.message)) {
        await send(`"${arg}" tidak ketemu di Wikipedia ID.`);
        return;
      }
      throw error;
    }
    if (!data.extract) { await send(`"${arg}" tidak ketemu di Wikipedia ID.`); return; }
    await send(`📚 *${data.title}*\n${data.extract.slice(0, 900)}\n${data.content_urls?.desktop?.page || ''}`);
    return;
  },
};
