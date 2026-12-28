// Syntax check semua file .js tanpa menjalankan bot / mengimpor zapo-js.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const files = ['index.js'];
for (const dir of ['lib', 'lib/scrapers-lite', 'plugins']) {
  for (const f of readdirSync(join(root, dir)).filter((f) => f.endsWith('.js'))) files.push(`${dir}/${f}`);
}
let failed = 0;
for (const file of files) {
  const proc = Bun.spawnSync(['bun', 'build', join(root, file), '--target=bun', '--external=*', '--outfile=/dev/null']);
  if (proc.exitCode !== 0) {
    failed += 1;
    console.error(`✗ ${file}\n${proc.stderr.toString()}`);
  } else console.log(`✓ ${file}`);
}
process.exit(failed ? 1 : 0);
