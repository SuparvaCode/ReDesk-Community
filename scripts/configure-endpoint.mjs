import { writeFile } from 'node:fs/promises';
import signalOrigin from '../desktop/endpoint.cjs';

const origin = signalOrigin(process.env.REDESK_SIGNAL_URL);
await writeFile(new URL('../desktop/endpoint.json', import.meta.url), JSON.stringify({ origin }) + '\n');
