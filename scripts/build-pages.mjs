import { cp, mkdir, open, readFile, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import signalOrigin from '../desktop/endpoint.cjs';

const origin = signalOrigin(process.env.REDESK_SIGNAL_URL);
const endpoint = JSON.parse(await readFile('desktop/endpoint.json', 'utf8'));
if (endpoint.origin !== origin) throw new Error('Build the Windows installer for this viewer origin first.');
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const filename = 'ReDesk-Community-Setup-' + version + '-x64.exe';
const installer = join('release', filename);
const { size } = await stat(installer);
const directory = join('pages-out', 'installer', version);
const partSize = 20 * 1024 * 1024;
const parts = [];
const hash = createHash('sha256');

await cp('web', 'pages-out', { recursive: true });
const headers = await readFile('web/_headers', 'utf8');
await writeFile('pages-out/_headers', headers.replace('ws://127.0.0.1:8787', origin.replace(/^https/, 'wss')));
await mkdir(directory, { recursive: true });
const source = await open(installer, 'r');
try {
  for (let offset = 0; offset < size; offset += partSize) {
    const buffer = Buffer.allocUnsafe(Math.min(partSize, size - offset));
    const result = await source.read(buffer, 0, buffer.length, offset);
    if (result.bytesRead !== buffer.length) throw new Error('Could not read the complete installer.');
    hash.update(buffer);
    const name = 'part-' + String(parts.length).padStart(3, '0') + '.bin';
    await writeFile(join(directory, name), buffer);
    parts.push({ path: '/installer/' + version + '/' + name, size: buffer.length });
  }
} finally {
  await source.close();
}
const digest = hash.digest('hex');
await writeFile('pages-out/installer/manifest.json', JSON.stringify({ filename, size, sha256: digest, parts }) + '\n');
await writeFile('pages-out/_routes.json', JSON.stringify({ version: 1, include: ['/download', '/api/*'], exclude: [] }));
console.log(filename, size + ' bytes', digest);
