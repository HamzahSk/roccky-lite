// commands: vn
// description: kirim voice note dari URL audio
import { runTypedMedia } from '../../lib/media/media-command-helpers.js';

export default {
  commands: ['vn'],
  category: 'media',
  async run(ctx) {
    await runTypedMedia(ctx);
  },
};
