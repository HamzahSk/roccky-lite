// commands: text2qr
// description: teks jadi gambar QR
// Spec endpoint di lib/net/scrapers/maker.js, handler bersama di
// lib/core/maker-shared.js (pecahan maker.js lama).
import { runMakerCommand } from '../../lib/core/maker-shared.js';

export default {
  commands: ['text2qr'],
  run: runMakerCommand,
};
