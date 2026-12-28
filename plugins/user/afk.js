// commands: afk
// description: afk + notif mention user AFK
// hooks: message
import { afkIndex, clearAfk, me, numOf, setAfk } from '../../lib/core/user-shared.js';

export default {
  commands: ['afk'],
  category: 'user',
  async run(ctx) {
    const { client, jid, command, prefix, ui } = ctx;
    const text = String(ctx.text || '').trim();
    const send = (content, opts) => client.message.send(jid, content, opts);
    const id = me(ctx);

    if (command === 'afk') {
      if (['off', 'batal', 'clear'].includes(text.toLowerCase())) {
        const was = await clearAfk(ctx, id, { notify: false });
        await send(was ? '👋 AFK dimatikan, selamat datang kembali!' : 'Kamu sedang tidak AFK.');
        return;
      }
      if (/https?:\/\/|www\.|chat\.whatsapp\.com/i.test(text)) {
        await send('❌ Alasan AFK tidak boleh berisi link.');
        return;
      }
      const reason = text.slice(0, 200);
      await setAfk(ctx, id, reason);
      await send(`🏷️ @${numOf(id)} sekarang AFK${reason ? `: ${reason}` : ''}.`, { mentions: [id] });
      return;
    }
  },

  // Hook grup: kembali dari AFK + notif mention AFK. Form daftar
  // teks polos ditangani user/daftar.js; di user.js lama daftarStep
  // jalan duluan dan mengonsumsi pesan (AFK dilewati). Urutan hook
  // loader alfabetis (afk sebelum daftar), jadi jaga perilaku itu:
  // sesi daftar aktif untuk pengirim di chat ini = lewati AFK.
  async onMessage(ctx) {
    const text = String(ctx.text || '').trim();
    if (!text || text.startsWith(ctx.prefix)) return;
    if (ctx.state.get(`daftar:${ctx.jid}:${me(ctx)}`)) return;
    const id = me(ctx);
    const index = afkIndex(ctx);
    if (index[id]) await clearAfk(ctx, id).catch(() => {});
    const mentioned = [...new Set([...(ctx.mentions || []), ctx.quotedSender].filter(Boolean))]
      .filter((m) => index[m] && numOf(m) !== numOf(id)).slice(0, 3);
    for (const target of mentioned) {
      const throttleKey = `afk:notify:${ctx.jid}:${target}`;
      if (Date.now() - (ctx.state.get(throttleKey, 0) || 0) < 60_000) continue;
      ctx.state.set(throttleKey, Date.now());
      const entry = index[target];
      await ctx.client.message.send(ctx.jid,
        `🏷️ @${numOf(target)} sedang AFK sejak ${ctx.fmt.dur(Date.now() - entry.at)} lalu${entry.reason ? `: ${entry.reason}` : ''}.`,
        { mentions: [target] }).catch(() => {});
    }
  },
};
