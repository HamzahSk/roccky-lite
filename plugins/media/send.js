// commands: doc, audio, video, img
// description: kirim dokumen/audio/video/gambar dari URL
import { runTypedMedia } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['doc', 'audio', 'video', 'img'],
  category: 'media',
  async run(ctx) {
    await runTypedMedia(ctx);
  },
};
