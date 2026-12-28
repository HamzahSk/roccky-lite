// commands: suno
// description: buat lagu AI Suno dari lirik
import { sendApiMedia } from '../../lib/net/apis.js';
import { generateSong } from '../../lib/net/scrapers/ai.js';
import { startProgress } from '../../lib/core/ai-shared.js';

export default {
  commands: ['suno'],
  category: 'ai',
  async run(ctx) {
    const { client, jid, command, text, net, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();

    // --- Suno ---
    if (command === 'suno') {
      const [lyrics = '', title = '', tags = 'Acoustic', instrumental = 'no'] =
        arg.split('|').map((s) => s.trim());
      if (!lyrics || !title) {
        await send(`👉🏻 Contoh: ${prefix}suno [Verse]\\nI watch you from a quiet place\\n[Chorus]\\nBrother, you're my only light | Close to You | Acoustic\nFormat: lirik | judul | tag | instrumental yes/no (digabung jadi prompt Suno)`);
        return;
      }
      const progress = await startProgress(ctx, `🎵 Membuat lagu "${title}" di Suno… (bisa lama)`);
      try {
        const songs = await generateSong({
          title: title.slice(0, 200), lyrics: lyrics.slice(0, 5000),
          tags: tags || 'Acoustic', instrumental: instrumental.toLowerCase() === 'yes',
        });
        await progress.update('📤 Mengirim lagu…');
        for (const song of songs) {
          await ui.sendCard(client, jid, {
            title: `🎵 ${song.title}`,
            body: `Lagu AI Suno — ${song.title}\nBuat lagi: ${prefix}suno <lirik> | <judul> | <tag>`,
            footer: 'roccky-lite • Suno',
            thumbnailUrl: song.imageUrl || undefined,
            net,
          }).catch(() => {});
          await sendApiMedia(ctx, song.audioUrl, {
            type: 'audio', fileName: `${song.title}.mp3`,
          });
        }
        await progress.done('✅ Lagu selesai');
      } catch (error) {
        await progress.done('❌ Suno gagal');
        await send(`❌ ${String(error.message || error).slice(0, 300)}`);
      }
      return;
    }
  },
};
