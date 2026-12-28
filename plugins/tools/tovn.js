// commands: tovn
// description: audio/video jadi voice note
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
import { resolveMedia } from '../../lib/core/tools-shared.js';

export default {
  commands: ['tovn'],
  async run(ctx) {
    const { client, jid, text, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = text.trim();
    const media = await resolveMedia(ctx, {
      kinds: ['audioMessage', 'videoMessage'],
      maxBytes: ctx.config.mediaMaxBytes, allowUrl: false,
    });
    if (!media) { await send(`Reply audio dengan ${prefix}tovn untuk menjadikannya voice note.`); return; }
    try {
      // Video pun bisa: lib/media/audio.js mengekstrak track audio dan
      // mengonversinya ke OGG/Opus (ffmpeg statis unduh sekali).
      await ui.sendMedia(client, jid, {
        type: 'vn', media: media.path,
        mimetype: media.mimetype || 'audio/ogg; codecs=opus',
      });
    } finally { media.cleanup(); }
  },
};
