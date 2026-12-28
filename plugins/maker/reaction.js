// commands: kiss, cry, wave, poke, waifu, neko, shinobu, megumin, bully, cuddle, hug, awoo, kicked, pat, smug, bonk, yeet, blush, smile, highfive, handhold, nom, bite, glomp, slap, kill, happy, wink, dance, cringe
// description: reaksi anime nekos.best (sticker + mention)
// Spec endpoint di lib/net/scrapers/maker.js, handler bersama di
// lib/core/maker-shared.js (pecahan maker.js lama).
import { runMakerCommand } from '../../lib/core/maker-shared.js';

export default {
  commands: ['kiss', 'cry', 'wave', 'poke', 'waifu', 'neko', 'shinobu', 'megumin', 'bully', 'cuddle', 'hug', 'awoo', 'kicked', 'pat', 'smug', 'bonk', 'yeet', 'blush', 'smile', 'highfive', 'handhold', 'nom', 'bite', 'glomp', 'slap', 'kill', 'happy', 'wink', 'dance', 'cringe'],
  run: runMakerCommand,
};
