// commands: ptv
// description: kirim video bulat dari URL video
import { runTypedMedia } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['ptv'],
  category: 'media',
  async run(ctx) {
    await runTypedMedia(ctx);
  },
};
