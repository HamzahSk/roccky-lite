// commands: playch, playvidch, ptvch, setchdesc, setchname, setchpp, upch
// description: channel WA: nama/desc/foto (owner), upload/play (partner)
import { manageGate, channelOf } from '../../lib/core/manage-shared.js';
import { imageJpegBytes } from '../../lib/core/group-moderation.js';

const OWNER_ONLY = new Set(['setchname', 'setchdesc', 'setchpp']);

export default {
  commands: ['playch', 'playvidch', 'ptvch', 'setchdesc', 'setchname', 'setchpp', 'upch'],
  category: 'owner',
  async run(ctx) {
    const { client, jid, command, text, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();
    if (await manageGate(ctx, send, OWNER_ONLY)) return;

    // --- channel: nama/desc/foto (owner) ---------------------------------
    if (['setchname', 'setchdesc', 'setchpp'].includes(command)) {
      const { id: ch, rest } = await channelOf(ctx, { save: true });
      if (!ch) {
        await send(`Channel belum diset. Pakai sekali dengan JID-nya: ${prefix}${command} 120363xxx@newsletter <nilai> — JID tersimpan untuk berikutnya.`);
        return;
      }
      if (command === 'setchpp') {
        const media = await ctx.downloadMedia({ maxBytes: 5 * 1048576 }).catch(() => null);
        if (!media || media.kind !== 'image') {
          media?.cleanup();
          await send(`Reply/kirim gambar dengan caption ${prefix}setchpp`);
          return;
        }
        try {
          await client.newsletter.update(ch, { picture: await imageJpegBytes(ctx, media.path) });
          await send('✅ Foto channel diganti.');
        } finally { media.cleanup(); }
        return;
      }
      const isName = command === 'setchname';
      if (!rest) { await send(`Pakai: ${prefix}${command} [jid@newsletter] <${isName ? 'nama, maks 100' : 'deskripsi, maks 1000'}>`); return; }
      if (rest.length > (isName ? 100 : 1000)) { await send(`❌ Maks ${isName ? 100 : 1000} karakter.`); return; }
      await client.newsletter.update(ch, isName ? { name: rest } : { description: rest });
      await send(isName ? `✅ Nama channel diganti: *${rest}*` : '✅ Deskripsi channel diperbarui.');
      return;
    }


    // --- partner: upload channel -------------------------------------------
    if (['playch', 'playvidch', 'ptvch', 'upch'].includes(command)) {
      const { id: ch, rest } = await channelOf(ctx);
      if (!ch) {
        await send(`Channel belum diset. Owner set sekali via ${prefix}setchname 120363xxx@newsletter <nama>, atau sertakan JID: ${prefix}${command} 120363xxx@newsletter <isi>`);
        return;
      }
      const wantType = { playch: 'audio', playvidch: 'video', ptvch: 'ptv' }[command];
      const media = await ctx.downloadMedia().catch(() => null);
      const urlMatch = rest.match(/^https?:\/\/\S+/);
      let spool = null;
      try {
        if (media) {
          await client.newsletter.send(ch, ctx.ui.mediaMessage({
            type: wantType || (media.kind === 'sticker' ? 'sticker' : media.kind),
            media: media.path, mimetype: media.mimetype || undefined,
            caption: rest || media.caption || undefined,
            ptt: command === 'playch' ? true : undefined,
          }));
        } else if (urlMatch) {
          spool = await ctx.net.spool(urlMatch[0], { maxBytes: ctx.config.mediaMaxBytes });
          const ct = spool.contentType || '';
          const kind = wantType || (/^image\//.test(ct) ? 'image'
            : /^video\//.test(ct) ? 'video' : /^audio\//.test(ct) ? 'audio' : 'document');
          await client.newsletter.send(ch, ctx.ui.mediaMessage({
            type: kind, media: spool.path, mimetype: ct || undefined,
            caption: rest.slice(urlMatch[0].length).trim() || undefined,
            ptt: command === 'playch' ? true : undefined,
          }));
        } else if (command === 'upch' && rest) {
          await client.newsletter.send(ch, rest);
        } else if (command === 'upch') {
          await send(`Pakai: ${prefix}upch <teks / url media>, atau reply media dengan ${prefix}upch [caption]`);
          return;
        } else {
          await send(`🎵 Pencarian+download YouTube untuk ${prefix}${command} belum terhubung di lite (batch explore). Sementara: reply media atau beri URL media langsung, contoh ${prefix}${command} https://…/lagu.mp3`);
          return;
        }
        await send(`✅ Terkirim ke channel (${command}).`);
      } finally {
        media?.cleanup();
        spool?.cleanup();
      }
    }
  },
};
