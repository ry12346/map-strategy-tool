// Builds once, then runs the independent parts side by side.
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
execFileSync('node', ['build.mjs', '--test'], { cwd: root });
const codes = await Promise.all(['share', 'board', 'single', 'photo', 'clan', 'traffic'].map(name => new Promise(resolve => {
  const p = spawn('node', [`tests/e2e/${name}.mjs`], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  p.stdout.on('data', d => { out += d; });
  p.on('close', code => { console.log(`== ${name}\n${out}`); resolve(code); });
})));
process.exit(codes.some(Boolean) ? 1 : 0);
