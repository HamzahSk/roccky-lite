// commands: ai, claude, copilot, deepsearch, deepseek, dgaf, dolphin, dreamanalyze, gita, glm, hammer, nexray, perplexity
// description: chat AI gateway (13 alias, satu handler; aktif bila owner set AI_GATEWAY_KEY)
import { resolveGateway, askGateway } from '../../lib/net/scrapers/ai.js';
import { splitText, startProgress } from '../../lib/core/ai-shared.js';

const GATEWAY_COMMANDS = ['ai', 'claude', 'copilot', 'deepsearch', 'deepseek',
  'dgaf', 'dolphin', 'dreamanalyze', 'gita', 'glm', 'hammer', 'nexray', 'perplexity'];

export default {
  commands: ['ai', 'claude', 'copilot', 'deepsearch', 'deepseek', 'dgaf', 'dolphin', 'dreamanalyze', 'gita', 'glm', 'hammer', 'nexray', 'perplexity'],
  category: 'ai',
  async run(ctx) {
    const { client, jid, command, text, net, ui, prefix } = ctx;
    const send = (content, opts) => client.message.send(jid, content, opts);
    const arg = String(text || '').trim();

    // --- 13 alias text-gen: satu handler gateway ---
    if (GATEWAY_COMMANDS.includes(command)) {
      if (!arg) { await send(`👉🏻 Contoh: ${prefix}${command} halo, jelaskan fotosintesis`); return; }
      const gateway = resolveGateway(ctx.config);
      if (!gateway.configured) {
        await send([
          `❌ AI chat (${prefix}${command}) belum aktif: owner belum mengatur API key gateway.`,
          '',
          'Owner mengaktifkan lewat env panel (jangan kirim key di chat):',
          '• AI_GATEWAY_KEY=<api key> (wajib)',
          '• AI_GATEWAY_URL=<base URL OpenAI-compatible> (opsional, default https://api.openai.com/v1)',
          '• AI_GATEWAY_MODEL=<nama model> (opsional, default gpt-4o-mini)',
          'Lalu restart bot. Semua alias ai/claude/deepseek/dll memakai model yang sama itu.',
          '',
          `Sementara itu tool belajar tetap jalan: ${prefix}mindgrasp`,
        ].join('\n'));
        return;
      }
      const progress = await startProgress(ctx, `🤖 ${command} berpikir…`);
      try {
        const answer = await askGateway(gateway, arg);
        for (const chunk of splitText(answer)) await send(chunk);
        await progress.done(`✅ ${command} selesai`);
      } catch (error) {
        await progress.done('❌ AI gagal');
        await send(`❌ ${String(error.message || error).slice(0, 300)}`);
      }
    }
  },
};
