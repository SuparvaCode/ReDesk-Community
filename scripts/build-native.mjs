import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const framework = join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const folder = join(process.cwd(), 'desktop', 'native');
const result = spawnSync(join(framework, 'csc.exe'), [
  '/nologo', '/optimize+', '/target:winexe', '/platform:x64',
  '/out:' + join(folder, 'ReDeskInput.exe'), join(folder, 'Input.cs')
], { stdio: 'inherit' });

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
