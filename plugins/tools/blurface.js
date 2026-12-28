// commands: blurface
// description: buramkan wajah di gambar (provider)
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
// Handler data-driven IMAGE_PROVIDER di lib/core/tools-shared.js.
import { runImageProviderCommand } from '../../lib/core/tools-shared.js';

export default {
  commands: ['blurface'],
  run: runImageProviderCommand,
};
