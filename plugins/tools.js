// commands: cuaca, kurs, tr, wiki, qr, sholat
// category: tools
// description: cuaca/kurs/translate/wiki/qr/jadwal sholat (API publik)
// Semua lewat ctx.net (timeout + cap ukuran, tanpa API key): Open-Meteo,
// Frankfurter, MyMemory, Wikipedia ID, qrserver, Aladhan. Kerja berat di
// layanan luar; panel hanya orkestrasi.
const WEATHER = {
  0: 'cerah ☀️', 1: 'cerah berawan 🌤️', 2: 'berawan ⛅', 3: 'mendung ☁️',
  45: 'berkabut 🌫️', 48: 'berkabut 🌫️', 51: 'gerimis 🌦️', 53: 'gerimis 🌦️',
  55: 'gerimis 🌦️', 61: 'hujan ringan 🌧️', 63: 'hujan 🌧️', 65: 'hujan lebat 🌧️',
  80: 'hujan lokal 🌦️', 81: 'hujan 🌧️', 82: 'hujan lebat 🌧️',
  95: 'badai petir ⛈️', 96: 'badai petir ⛈️', 99: 'badai petir ⛈️',
};
const enc = encodeURIComponent;

export default {
  commands: ['cuaca', 'kurs', 'tr', 'wiki', 'qr', 'sholat'],
  category: 'tools',
  async run(ctx) {
    const { client, jid, command, text, net, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();

    if (command === 'cuaca') {
      const city = arg || ctx.config.city;
      const geo = await net.fetchJson(
        `https://geocoding-api.open-meteo.com/v1/search?name=${enc(city)}&count=1&language=id&format=json`);
      const place = geo.results?.[0];
      if (!place) { await send(`Kota "${city}" tidak ketemu.`); return; }
      const wx = await net.fetchJson(
        `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}`
        + '&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&timezone=auto');
      const c = wx.current;
      await send(`🌦️ *${place.name}* — ${WEATHER[c.weather_code] || 'tidak diketahui'}\n`
        + `🌡️ ${c.temperature_2m}°C • 💧 ${c.relative_humidity_2m}% • 🌬️ ${c.wind_speed_10m} km/j`);
      return;
    }

    if (command === 'kurs') {
      const parts = arg.toUpperCase().split(/\s+/).filter(Boolean);
      const amount = Number(parts[0]) > 0 ? Number(parts.shift()) : 1;
      const from = parts[0] || 'USD';
      const to = parts[1] || 'IDR';
      const data = await net.fetchJson(
        `https://api.frankfurter.app/latest?amount=${amount}&from=${enc(from)}&to=${enc(to)}`);
      const rate = data.rates?.[to];
      if (rate == null) { await send(`Kurs ${from}→${to} tidak tersedia. Contoh: ${prefix}kurs 100 USD IDR`); return; }
      await send(`💱 ${amount} ${from} = *${rate.toLocaleString('id-ID')} ${to}* (${data.date})`);
      return;
    }

    if (command === 'tr') {
      const [target, ...rest] = arg.split(/\s+/);
      const body = rest.join(' ');
      if (!target || target.length > 5 || !body) {
        await send(`Pakai: ${prefix}tr en halo dunia  (target bahasa + teks; sumber ditebak id/en)`);
        return;
      }
      const source = target.toLowerCase() === 'id' ? 'en' : 'id';
      const data = await net.fetchJson(
        `https://api.mymemory.translated.net/get?q=${enc(body.slice(0, 450))}&langpair=${source}|${target.toLowerCase()}`);
      const translated = data.responseData?.translatedText;
      if (!translated) { await send('Translate gagal, coba lagi nanti.'); return; }
      await send(`🌐 (${source}→${target.toLowerCase()}) ${translated}`);
      return;
    }

    if (command === 'wiki') {
      if (!arg) { await send(`Pakai: ${prefix}wiki <topik>`); return; }
      const data = await net.fetchJson(
        `https://id.wikipedia.org/api/rest_v1/page/summary/${enc(arg.replace(/\s+/g, '_'))}`);
      if (!data.extract) { await send(`"${arg}" tidak ketemu di Wikipedia ID.`); return; }
      await send(`📚 *${data.title}*\n${data.extract.slice(0, 900)}\n${data.content_urls?.desktop?.page || ''}`);
      return;
    }

    if (command === 'qr') {
      if (!arg) { await send(`Pakai: ${prefix}qr <teks/url>`); return; }
      const spool = await net.spool(
        `https://api.qrserver.com/v1/create-qr-code/?size=512x512&data=${enc(arg.slice(0, 900))}`,
        { maxBytes: 1024 * 1024, ext: '.png' });
      try {
        await send({ type: 'image', media: spool.path, mimetype: 'image/png', caption: '🔳 QR roccky-lite' });
      } finally { spool.cleanup(); }
      return;
    }

    if (command === 'sholat') {
      const city = arg || ctx.config.city;
      const data = await net.fetchJson(
        `https://api.aladhan.com/v1/timingsByCity?city=${enc(city)}&country=Indonesia&method=20`);
      const t = data.data?.timings;
      if (!t) { await send(`Jadwal sholat "${city}" tidak ketemu.`); return; }
      await send(`🕌 *Jadwal sholat ${city}* (${data.data.date.readable})\n`
        + `Subuh ${t.Fajr} • Dzuhur ${t.Dhuhr} • Ashar ${t.Asr}\n`
        + `Maghrib ${t.Maghrib} • Isya ${t.Isha}`);
    }
  },
};
