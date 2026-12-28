// commands: hd
// description: HD gambar iLoveIMG / video premium
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
import { isHttpUrl, resolveMedia, readBytes, providerImageUrl } from '../../lib/core/tools-shared.js';
import { apiJson, pickUrl, sendApiMedia } from '../../lib/net/apis.js';
import { iloveimgUpscale, normalizeMultiplier } from '../../lib/net/scrapers/tools.js';
import { rmSync, writeFileSync } from 'node:fs';

export default {
  commands: ['hd'],
  async run(ctx) {
    const { client, jid, text, net, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const args = arg.split(/\s+/).filter(Boolean);
    const media = await resolveMedia(ctx, {
      kinds: ['imageMessage', 'videoMessage', 'stickerMessage'],
      maxBytes: Math.min(ctx.config.mediaMaxBytes, 16 * 1048576),
    });
    if (!media) {
      await send(`Kirim/reply gambar dengan caption ${prefix}hd [2|4], atau ${prefix}hd <url gambar>`);
      return;
    }
    try {
      const isVideo = media.key === 'videoMessage' || /^video\//.test(media.mimetype);
      if (isVideo) {
        if (await ctx.premiumGate(send)) return;
        const { url, note } = await providerImageUrl(ctx, media);
        // faa hdvid 404 live 2026-12-28; pengganti nexray tools/hdvideo.
        const data = await apiJson(net, 'nexray', 'tools/hdvideo', { url },
          { timeoutMs: 60_000 });
        const out = data?.result?.download_url || pickUrl(data);
        if (!out) throw new Error('provider HD video tidak mengembalikan hasil');
        await sendApiMedia(ctx, out, { type: 'video', caption: `✅ Video HD.${note}` });
        return;
      }
      const scaleArg = args.find((a) => !isHttpUrl(a));
      const multiplier = normalizeMultiplier(scaleArg || 2);
      const result = await iloveimgUpscale(readBytes(media), {
        multiplier, mime: media.mimetype,
        maxDownloadBytes: ctx.config.mediaMaxBytes,
      });
      const outPath = net.tmpPath('.img');
      try {
        writeFileSync(outPath, result.bytes);
        await ui.sendMedia(client, jid, {
          type: 'image', media: outPath,
          mimetype: result.contentType || 'image/jpeg',
          caption: `✅ Gambar ditingkatkan ke HD ${multiplier}x (iLoveIMG).`,
        });
      } finally { rmSync(outPath, { force: true }); }
    } finally { media.cleanup(); }
    return;
  },
};
