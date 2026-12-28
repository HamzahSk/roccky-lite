// commands: tr
// description: translate teks (gtx + MyMemory)
// Pecahan tools.js lama (API publik via ctx.net, tanpa API key).
// MyMemory 429 kuota IP bersama: gtx primer (sl=auto) + MyMemory cadangan.
const enc = encodeURIComponent;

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
  commands: ['tr'],
  async run(ctx) {
    const { client, jid, text, net, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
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
  },
};
