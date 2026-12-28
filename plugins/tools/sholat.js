// commands: sholat
// description: jadwal sholat kota (Aladhan)
// Pecahan tools.js lama (API publik via ctx.net, tanpa API key).
const enc = encodeURIComponent;

export default {
  commands: ['sholat'],
  async run(ctx) {
    const { client, jid, text, net } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const city = arg || ctx.config.city;
    // Endpoint ini 302 ke /v1/timingsByCity/<tanggal>; ctx.net mengikuti.
    const data = await net.fetchJson(
      `https://api.aladhan.com/v1/timingsByCity?city=${enc(city)}&country=Indonesia&method=20`,
      { timeoutMs: 15_000 });
    const t = data.data?.timings;
    if (!t) { await send(`Jadwal sholat "${city}" tidak ketemu.`); return; }
    await send(`🕌 *Jadwal sholat ${city}* (${data.data.date.readable})\n`
      + `Subuh ${t.Fajr} • Dzuhur ${t.Dhuhr} • Ashar ${t.Asr}\n`
      + `Maghrib ${t.Maghrib} • Isya ${t.Isha}`);
  },
};
