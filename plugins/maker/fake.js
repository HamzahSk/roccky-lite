// commands: fakecall, fakedana, fakefbcomment, fakeff, fakeml, fakestory, fakethreads, fakettcomment, fakettprofile, fakewachannel, fakewagroup, fakeytcomment
// description: fake profil/komentar/call/dana/story (data-driven)
// Spec endpoint di lib/net/scrapers/maker.js, handler bersama di
// lib/core/maker-shared.js (pecahan maker.js lama).
import { runMakerCommand } from '../../lib/core/maker-shared.js';

export default {
  commands: ['fakecall', 'fakedana', 'fakefbcomment', 'fakeff', 'fakeml', 'fakestory', 'fakethreads', 'fakettcomment', 'fakettprofile', 'fakewachannel', 'fakewagroup', 'fakeytcomment'],
  run: runMakerCommand,
};
