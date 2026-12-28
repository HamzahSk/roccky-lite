// commands: ffstalk
// description: stalk profil Free Fire publik (premium)
// Pecahan tools-extra.js lama; helper bersama lib/core/tools-shared.js.
// Handler data-driven STALK + formatStalk di lib/core/tools-shared.js.
import { runStalkCommand } from '../../lib/core/tools-shared.js';

export default {
  commands: ['ffstalk'],
  run: runStalkCommand,
};
