// Syntax check semua file .js (rekursif: lib/**, plugins/** termasuk
// subfolder kategori, test/) tanpa menjalankan bot / mengimpor zapo-js.
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dir, '..', '..');
const files = ['index.js'];
for (const dir of ['lib', 'plugins', 'test']) {
  for (const entry of readdirSync(join(root, dir), { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.mjs'))) {
      files.push(relative(root, join(entry.parentPath, entry.name)));
    }
  }
}
files.sort();
let failed = 0;
for (const file of files) {
  const proc = Bun.spawnSync(['bun', 'build', join(root, file), '--target=bun', '--external=*', '--outfile=/dev/null']);
  if (proc.exitCode !== 0) {
    failed += 1;
    console.error(`✗ ${file}\n${proc.stderr.toString()}`);
  } else console.log(`✓ ${file}`);
}
console.log(`check: ${files.length - failed}/${files.length} file bersih`);
process.exit(failed ? 1 : 0);
