// commands: qr
// description: teks/url jadi gambar QR (qrserver)
// Pecahan tools.js lama (API publik via ctx.net, tanpa API key).
const enc = encodeURIComponent;

export default {
  commands: ['qr'],
  async run(ctx) {
    const { client, jid, text, net, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    if (!arg) { await send(`Pakai: ${prefix}qr <teks/url>`); return; }
    const spool = await net.spool(
      `https://api.qrserver.com/v1/create-qr-code/?size=512x512&data=${enc(arg.slice(0, 900))}`,
      { maxBytes: 1024 * 1024, ext: '.png', timeoutMs: 15_000 });
    try {
      await send({ type: 'image', media: spool.path, mimetype: 'image/png', caption: '🔳 QR roccky-lite' });
    } finally { spool.cleanup(); }
    return;
  },
};
