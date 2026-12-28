// commands: brat, bratanime, bratgirl, brathd
// description: sticker brat/bratanime/bratgirl/brathd (brathd premium)
// Spec endpoint di lib/net/scrapers/maker.js, handler bersama di
// lib/core/maker-shared.js (pecahan maker.js lama).
import { runMakerCommand } from '../../lib/core/maker-shared.js';

export default {
  commands: ['brat', 'bratanime', 'bratgirl', 'brathd'],
  run: runMakerCommand,
};
