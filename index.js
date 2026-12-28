// roccky-lite — eksperimen bot WhatsApp paling ringan (Bun + zapo-js).
// Target: panel Pterodactyl RAM 500 MB. Lihat PLAN.md untuk budget & kriteria.
import { join } from 'node:path';
import { loadPlugins, watchPlugins } from './lib/plugins.js';

const PREFIX = process.env.PREFIX || '.';
const PHONE = (process.env.BOT_PHONE || '').replace(/\D/g, ''); // nomor cadangan, format 628xxx
const DRY = process.argv.includes('--dry-run');

let plugins = await loadPlugins(join(import.meta.dir, 'plugins'));
console.log(`[lite] ${plugins.size} command dimuat: ${[...plugins.keys()].join(', ')}`);

if (DRY) {
  // Mode mock: tanpa import zapo-js, tanpa koneksi WhatsApp.
  const { state } = await import('./lib/state.js');
  const sent = [];
  const mockClient = { message: { send: async (jid, content, opts) => {
    sent.push({ jid, content, opts });
    return { id: `mock-${sent.length}` };
  } } };
  for (const command of ['ping', 'menu', 'list', 'progress']) {
    await plugins.get(command).run({ client: mockClient, jid: '0@s.whatsapp.net', command, text: '', state });
  }
  console.log(`[dry-run] ${sent.length} pesan mock terkirim, RSS ${Math.round(process.memoryUsage().rss / 1048576)} MB`);
  process.exit(0);
}

watchPlugins(join(import.meta.dir, 'plugins'), (next) => {
  plugins = next;
  console.log(`[lite] plugin di-reload: ${[...plugins.keys()].join(', ')}`);
});

const { WaClient, createStore, ConsoleLogger } = await import('zapo-js');
const { createSqliteStore } = await import('@zapo-js/store-sqlite');
const { state } = await import('./lib/state.js');

// Session persisten di .auth/ (bun:sqlite driver, tanpa native addon).
// Archive pesan/thread/kontak dimatikan ('none') demi RAM & disk.
const store = createStore({
  backends: { sqlite: createSqliteStore({ path: '.auth/session.sqlite', driver: 'bun' }) },
  providers: {
    auth: 'sqlite', signal: 'sqlite', preKey: 'sqlite', session: 'sqlite',
    identity: 'sqlite', senderKey: 'sqlite', appState: 'sqlite', privacyToken: 'sqlite',
    messages: 'none', threads: 'none', contacts: 'none',
  },
});

const client = new WaClient({ store, sessionId: 'lite' }, new ConsoleLogger('warn'));

client.on('auth_pairing_required', async () => {
  if (!PHONE) {
    console.log('[lite] Set env BOT_PHONE=628xxx untuk pairing code, atau scan QR dari log.');
    return;
  }
  const code = await client.auth.requestPairingCode(PHONE, true);
  console.log(`[lite] Pairing code: ${code} — WhatsApp > Perangkat tertaut > Tautkan dengan nomor telepon`);
});
client.on('auth_qr', ({ qr }) => console.log('[lite] QR payload:', qr));
client.on('auth_paired', () => console.log('[lite] Terhubung ✅'));

client.on('message', async (event) => {
  const text = event.message?.conversation
    || event.message?.extendedTextMessage?.text
    || event.message?.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson
    || '';
  let commandText = text.trim();
  // Jawaban button/list datang sebagai paramsJson berisi id command.
  if (commandText.startsWith('{')) {
    try { commandText = JSON.parse(commandText).id || ''; } catch { return; }
  }
  if (!commandText.startsWith(PREFIX)) return;
  const [raw, ...rest] = commandText.slice(PREFIX.length).split(/\s+/);
  const plugin = plugins.get(raw?.toLowerCase());
  if (!plugin) return;
  try {
    await plugin.run({
      client, event, state,
      jid: event.key.remoteJid,
      sender: event.key.participant || event.key.remoteJid,
      command: raw.toLowerCase(),
      text: rest.join(' '),
    });
  } catch (error) {
    console.error('[lite] command gagal:', error.message);
  }
});

await client.connect();
console.log(`[lite] jalan, RSS ${Math.round(process.memoryUsage().rss / 1048576)} MB`);
