// commands: kurs
// description: kurs mata uang (Frankfurter)
// Pecahan tools.js lama (API publik via ctx.net, tanpa API key).
// frankfurter pindah api.frankfurter.app (301) -> api.frankfurter.dev/v1.
const enc = encodeURIComponent;

export default {
  commands: ['kurs'],
  async run(ctx) {
    const { client, jid, text, net, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const parts = arg.toUpperCase().split(/\s+/).filter(Boolean);
    const amount = Number(parts[0]) > 0 ? Number(parts.shift()) : 1;
    const from = parts[0] || 'USD';
    const to = parts[1] || 'IDR';
    const data = await net.fetchJson(
      `https://api.frankfurter.dev/v1/latest?amount=${amount}&from=${enc(from)}&to=${enc(to)}`,
      { timeoutMs: 15_000 });
    const rate = data.rates?.[to];
    if (rate == null) { await send(`Kurs ${from}→${to} tidak tersedia. Contoh: ${prefix}kurs 100 USD IDR`); return; }
    await send(`💱 ${amount} ${from} = *${rate.toLocaleString('id-ID')} ${to}* (${data.date})`);
    return;
  },
};
