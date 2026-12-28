// commands: cuaca
// description: cuaca kota (Open-Meteo)
// Pecahan tools.js lama (API publik via ctx.net, tanpa API key).
const WEATHER = {
  0: 'cerah ☀️', 1: 'cerah berawan 🌤️', 2: 'berawan ⛅', 3: 'mendung ☁️',
  45: 'berkabut 🌫️', 48: 'berkabut 🌫️', 51: 'gerimis 🌦️', 53: 'gerimis 🌦️',
  55: 'gerimis 🌦️', 61: 'hujan ringan 🌧️', 63: 'hujan 🌧️', 65: 'hujan lebat 🌧️',
  80: 'hujan lokal 🌦️', 81: 'hujan 🌧️', 82: 'hujan lebat 🌧️',
  95: 'badai petir ⛈️', 96: 'badai petir ⛈️', 99: 'badai petir ⛈️',
};
const enc = encodeURIComponent;

export default {
  commands: ['cuaca'],
  async run(ctx) {
    const { client, jid, text, net } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const city = arg || ctx.config.city;
    const geo = await net.fetchJson(
      `https://geocoding-api.open-meteo.com/v1/search?name=${enc(city)}&count=1&language=id&format=json`,
      { timeoutMs: 15_000 });
    const place = geo.results?.[0];
    if (!place) { await send(`Kota "${city}" tidak ketemu.`); return; }
    const wx = await net.fetchJson(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}`
      + '&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&timezone=auto',
      { timeoutMs: 15_000 });
    const c = wx.current;
    if (!c) { await send(`Cuaca "${place.name}" lagi tidak tersedia.`); return; }
    await send(`🌦️ *${place.name}* — ${WEATHER[c.weather_code] || 'tidak diketahui'}\n`
      + `🌡️ ${c.temperature_2m}°C • 💧 ${c.relative_humidity_2m}% • 🌬️ ${c.wind_speed_10m} km/j`);
    return;
  },
};
