// commands: dl
// description: download media dari URL langsung
import { TYPE_BY_MIME, mimeOf, fileNameOf } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['dl'],
  category: 'media',
  async run(ctx) {
    const { client, jid, text, net, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const [url, ...rest] = text.trim().split(/\s+/).filter(Boolean);
    const caption = rest.join(' ').trim() || undefined;
    const maxMb = Math.round(ctx.config.mediaMaxBytes / 1048576);
    if (!/^https?:\/\//.test(url || '')) {
      await send(`Pakai: ${prefix}dl <url media langsung> (maks ${maxMb} MB)`);
      return;
    }
    const spool = await net.spool(url, { maxBytes: ctx.config.mediaMaxBytes });
    try {
      const mimetype = mimeOf(url, spool.contentType);
      const type = TYPE_BY_MIME.find(([re]) => re.test(mimetype))?.[1] || 'document';
      await ui.sendMedia(client, jid, {
        type,
        media: spool.path,
        mimetype: mimetype || 'application/octet-stream',
        fileName: type === 'document' ? fileNameOf(url, spool.contentType) : undefined,
        caption: caption || (type === 'document' ? undefined : `⬇️ ${(spool.size / 1048576).toFixed(1)} MB`),
      });
    } finally { spool.cleanup(); }
  },
};
