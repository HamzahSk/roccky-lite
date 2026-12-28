// commands: removewm
// description: hapus watermark gambar (provider, premium)
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
// Handler data-driven IMAGE_PROVIDER di lib/core/tools-shared.js.
import { runImageProviderCommand } from '../../lib/core/tools-shared.js';

export default {
  commands: ['removewm'],
  run: runImageProviderCommand,
};
