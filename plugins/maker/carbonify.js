// commands: carbonify
// description: gambar kode gaya Carbon
// Spec endpoint di lib/net/scrapers/maker.js, handler bersama di
// lib/core/maker-shared.js (pecahan maker.js lama).
import { runMakerCommand } from '../../lib/core/maker-shared.js';

export default {
  commands: ['carbonify'],
  run: runMakerCommand,
};
