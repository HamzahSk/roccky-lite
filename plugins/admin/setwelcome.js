// commands: setleft, setwelcome
// description: template pesan welcome/left grup (admin)
import { adminPreamble } from '../../lib/core/group-moderation.js';

export default {
  commands: ['setleft', 'setwelcome'],
  category: 'admin',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await adminPreamble(ctx, send)) return;

    if (command === 'setwelcome' || command === 'setleft') {
      const isWelcome = command === 'setwelcome';
      if (!arg) {
        await send(`Pakai: ${prefix}${command} <teks> — placeholder @user @group @count @desc (gaya lama +tag/+grup juga diterima)`);
        return;
      }
      const tpl = arg.replaceAll('+tag', '@user').replaceAll('+grup', '@group').slice(0, 1000);
      await ctx.db.groups.upsert(jid, { [isWelcome ? 'welcomeText' : 'goodbyeText']: tpl });
      // Sekalian nyalakan toggle-nya (state + db, pola group.js).
      const name = isWelcome ? 'welcome' : 'goodbye';
      ctx.state.set(`${name}:${jid}`, true);
      ctx.db.groups.upsert(jid, { [name]: true }).catch(() => {});
      ctx.db.chats.upsert(jid, { isGroup: true, [name]: true }).catch(() => {});
      await send(`✅ Pesan ${isWelcome ? 'welcome' : 'left'} disimpan & diaktifkan:\n${tpl}`);
      return;
    }
  },
};
