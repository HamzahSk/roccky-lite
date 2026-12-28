// commands: ttp
// description: sticker teks ttp
// Spec endpoint di lib/net/scrapers/maker.js, handler bersama di
// lib/core/maker-shared.js (pecahan maker.js lama).
import { runMakerCommand } from '../../lib/core/maker-shared.js';

export default {
  commands: ['ttp'],
  run: runMakerCommand,
};
