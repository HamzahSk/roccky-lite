// commands: ttstalk
// description: stalk profil TikTok publik (premium)
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
// Handler data-driven STALK + formatStalk di lib/core/tools-shared.js.
import { runStalkCommand } from '../../lib/core/tools-shared.js';

export default {
  commands: ['ttstalk'],
  run: runStalkCommand,
};
