// roccky-lite — bot WhatsApp konsep Takashi di atas Bun + zapo-js.
// Satu binary ELF (`bun build --compile`), tanpa node_modules di panel,
// plugin .js eksternal hot-reload. Target panel Pterodactyl RAM 500 MB.
// Layout di panel: ./roccky-lite  plugins/*.js  config.json  .auth/
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { liteHome, loadConfig } from './lib/home.js';
import { loadPlugins, watchPlugins } from './lib/plugins.js';
import { createState } from './lib/state.js';
import * as ui from './lib/interactive.js';

const VERSION = '0.2.0';
const HOME = liteHome();
const { phone: PHONE, prefix: PREFIX } = loadConfig(HOME);
const DRY = process.argv.includes('--dry-run');

if (process.argv.includes('--version')) { console.log(`roccky-lite ${VERSION}`); process.exit(0); }
if (process.argv.includes('--help')) {
  console.log(`roccky-lite ${VERSION}
Pakai: ./roccky-lite [--dry-run]
Env: BOT_PHONE=628xxx (pairing code), PREFIX=., LITE_HOME=/path
File eksternal di samping binary: plugins/*.js, config.json, .auth/`);
  process.exit(0);
}

const state = createState(HOME);
let plugins = await loadPlugins(join(HOME, 'plugins'));
console.log(`[lite] home=${HOME} ${plugins.size} command: ${[...plugins.keys()].join(', ') || '(tidak ada plugin)'}`);

if (DRY) {
  // Mode mock: tanpa koneksi WhatsApp. Membuktikan binary + plugin eksternal
  // + state SQLite jalan tanpa node_modules.
  const sent = [];
  const mockClient = { message: { send: async (jid, content, opts) => {
    sent.push({ jid, content, opts });
    return { id: `mock-${sent.length}` };
  } } };
  for (const command of ['ping', 'menu', 'list', 'progress']) {
    const plugin = plugins.get(command);
    if (!plugin) { console.error(`[dry-run] command .${command} tidak ada`); process.exit(1); }
    await plugin.run({ client: mockClient, jid: '0@s.whatsapp.net', command, text: '', state, ui });
  }
  console.log(`[dry-run] ${sent.length} pesan mock terkirim, RSS ${Math.round(process.memoryUsage().rss / 1048576)} MB`);
  process.exit(0);
}

watchPlugins(join(HOME, 'plugins'), (next) => {
  plugins = next;
  console.log(`[lite] plugin di-reload: ${[...plugins.keys()].join(', ')}`);
});

const { WaClient, createStore, ConsoleLogger } = await import('zapo-js');
const { createSqliteStore } = await import('@zapo-js/store-sqlite');

// Session persisten eksternal di <home>/.auth/ (bun:sqlite, tanpa native
// addon) — selamat saat binary diganti untuk update.
// Archive pesan/thread/kontak dimatikan ('none') demi RAM & disk.
mkdirSync(join(HOME, '.auth'), { recursive: true });
const store = createStore({
  backends: { sqlite: createSqliteStore({ path: join(HOME, '.auth', 'session.sqlite'), driver: 'bun' }) },
  providers: {
    auth: 'sqlite', signal: 'sqlite', preKey: 'sqlite', session: 'sqlite',
    identity: 'sqlite', senderKey: 'sqlite', appState: 'sqlite', privacyToken: 'sqlite',
    messages: 'none', threads: 'none', contacts: 'none',
  },
});

const client = new WaClient({ store, sessionId: 'lite' }, new ConsoleLogger('warn'));

client.on('auth_pairing_required', async () => {
  if (!PHONE) {
    console.log('[lite] Set env BOT_PHONE=628xxx (atau config.json {"phone":"628xxx"}) untuk pairing code.');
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
      client, event, state, ui,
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
