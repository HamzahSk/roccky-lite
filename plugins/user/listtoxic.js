// commands: listtoxic
// description: daftar kata terlarang
import { clearAfk, me } from '../../lib/core/user-shared.js';
// Default kata terlarang dari lib/constants.js roccky_bot (dedup);
// owner bisa override lewat settings.forbiddenWords (array string).
const DEFAULT_TOXIC = ['ajg', 'ajig', 'anjas', 'anjg', 'anjim', 'anjrot', 'anying', 'autis', 'bacod', 'bacot', 'bagong', 'bajingan', 'bangsad', 'bangsat', 'bastard', 'bego', 'bgsd', 'biadab', 'biadap', 'bitch', 'bngst', 'bodoh', 'bokep', 'cocote', 'coli', 'colmek', 'comli', 'dajjal', 'dancok', 'dongo', 'fuck', 'gelay', 'goblog', 'goblok', 'guoblog', 'guoblok', 'henceut', 'idiot', 'itil', 'jamet', 'jancok', 'jembut', 'jingan', 'kafir', 'kanjut', 'kanyut', 'keparat', 'kntl', 'kontol', 'loli', 'lont', 'lonte', 'meki', 'memek', 'ngentod', 'ngentot', 'ngewe', 'ngocok', 'ngtd', 'njeng', 'njing', 'njinx', 'oppai', 'pantek', 'peler', 'pepek', 'pilat', 'pler', 'pornhub', 'pucek', 'puki', 'pukimak', 'redhub', 'sange', 'setan', 'silit', 'telaso', 'tempek', 'tete', 'titit', 'tobrut', 'toket', 'tolol', 'tomlol', 'tytyd', 'xnxx'];

export default {
  commands: ['listtoxic'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    // Aktivitas command = kembali dari AFK (selain .afk itu sendiri,
    // persis preamble run() user.js lama).
    await clearAfk(ctx, id).catch(() => {});

    if (command === 'listtoxic') {
      const custom = await ctx.db.settings.get('forbiddenWords', null);
      const words = Array.isArray(custom) && custom.length ? custom : DEFAULT_TOXIC;
      await send(`🗣️ *TOXIC LIST* (${words.length} kata)\n${words.join(', ')}`);
      return;
    }
  },
};
