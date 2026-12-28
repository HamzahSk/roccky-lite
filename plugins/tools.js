// commands: cuaca, kurs, tr, wiki, qr, sholat
// category: tools
// description: cuaca/kurs/translate/wiki/qr/jadwal sholat (API publik)
// Semua lewat ctx.net (timeout + cap ukuran, tanpa API key): Open-Meteo,
// Frankfurter, Google Translate gtx (fallback MyMemory), Wikipedia ID,
// qrserver, Aladhan. Kerja berat di layanan luar; panel hanya orkestrasi.
// Diverifikasi live 2026-12-28: frankfurter pindah api.frankfurter.app
// (301) -> api.frankfurter.dev/v1; MyMemory 429 kuota IP bersama, jadi
// gtx primer (sl=auto, bahasa sumber terdeteksi) + MyMemory cadangan;
// Wikipedia 429 tanpa UA kontak, 200 dengan UA di bawah.
const WEATHER = {
  0: 'cerah ☀️', 1: 'cerah berawan 🌤️', 2: 'berawan ⛅', 3: 'mendung ☁️',
  45: 'berkabut 🌫️', 48: 'berkabut 🌫️', 51: 'gerimis 🌦️', 53: 'gerimis 🌦️',
  55: 'gerimis 🌦️', 61: 'hujan ringan 🌧️', 63: 'hujan 🌧️', 65: 'hujan lebat 🌧️',
  80: 'hujan lokal 🌦️', 81: 'hujan 🌧️', 82: 'hujan lebat 🌧️',
  95: 'badai petir ⛈️', 96: 'badai petir ⛈️', 99: 'badai petir ⛈️',
};
const enc = encodeURIComponent;
const WIKI_UA = 'roccky-lite/0.6 (+https://github.com/HamzahSk/roccky-lite; kontak via GitHub issues)';

// Bentuk asli gtx: [[["hello world","halo dunia",null,null,3,...]],null,"id",...]
export function parseGtx(data) {
  const segments = Array.isArray(data?.[0]) ? data[0] : [];
  const text = segments.map((s) => (typeof s?.[0] === 'string' ? s[0] : '')).join('').trim();
  return text ? { text, detected: typeof data?.[2] === 'string' ? data[2] : '' } : null;
}
export function parseMyMemory(data) {
  const text = data?.responseData?.translatedText;
  // MyMemory menaruh pesan kuota di translatedText saat 429.
  if (typeof text !== 'string' || !text.trim()
    || /QUERY LENGTH LIMIT|MYMEMORY WARNING|INVALID (SOURCE|TARGET) LANGUAGE/i.test(text)) return null;
  return { text: text.trim(), detected: '' };
}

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
    }

    if (command === 'kurs') {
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
    }

    if (command === 'tr') {
      const [target, ...rest] = arg.split(/\s+/);
      const body = rest.join(' ');
      if (!target || !/^[a-z]{2,3}(-[a-z]{2,4})?$/i.test(target) || !body) {
        await send(`Pakai: ${prefix}tr en halo dunia  (target bahasa + teks; sumber terdeteksi otomatis)`);
        return;
      }
      const tl = target.toLowerCase();
      const input = body.slice(0, 900);
      let result = null;
      try {
        result = parseGtx(await net.fetchJson(
          'https://translate.googleapis.com/translate_a/single'
          + `?client=gtx&sl=auto&tl=${enc(tl)}&dt=t&q=${enc(input)}`,
          { timeoutMs: 15_000, maxBytes: 256 * 1024 }));
      } catch { /* jatuh ke MyMemory */ }
      if (!result) {
        const source = tl === 'id' ? 'en' : 'id';
        try {
          result = parseMyMemory(await net.fetchJson(
            `https://api.mymemory.translated.net/get?q=${enc(input.slice(0, 450))}&langpair=${source}|${tl}`,
            { timeoutMs: 15_000 }));
          if (result) result.detected = source;
        } catch { /* dua-duanya gagal */ }
      }
      if (!result) { await send('❌ Translate lagi gagal (dua provider). Coba lagi nanti.'); return; }
      await send(`🌐 (${result.detected || 'auto'}→${tl}) ${result.text}`);
      return;
    }

    if (command === 'wiki') {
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
    }

    if (command === 'qr') {
      if (!arg) { await send(`Pakai: ${prefix}qr <teks/url>`); return; }
      const spool = await net.spool(
        `https://api.qrserver.com/v1/create-qr-code/?size=512x512&data=${enc(arg.slice(0, 900))}`,
        { maxBytes: 1024 * 1024, ext: '.png', timeoutMs: 15_000 });
      try {
        await send({ type: 'image', media: spool.path, mimetype: 'image/png', caption: '🔳 QR roccky-lite' });
      } finally { spool.cleanup(); }
      return;
    }

    if (command === 'sholat') {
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
    }
  },
};
