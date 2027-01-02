// dist/site       files for the shared edition (sent only to people who are logged in)
// dist/*.html     the single-file edition: opens with a double click, keeps plans in the browser
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const at = p => new URL(p, import.meta.url);
const test = process.argv.includes('--test'), out = test ? 'dist-test/' : 'dist/'; // --test adds hooks for the browser test and is never published
const terrain = readFileSync(at('data/pk3-terrain.bin.gz')), hash = b => createHash('sha256').update(b).digest('hex').slice(0, 12);
const html = readFileSync(at('src/client/index.html'), 'utf8'), css = (await build({ entryPoints: ['src/client/style.css'], absWorkingDir: at('.').pathname, bundle: true, minify: true, write: false })).outputFiles[0].text;
const icon = readFileSync(at('src/client/favicon.svg'));
const fill = (head, script) => html.replace('<!--HEAD-->', () => head).replace('<!--SCRIPT-->', () => script);

async function bundle(local) { // the site loads the picture reader only when it is used; the single file holds everything
  const r = await build({
    entryPoints: { app: 'src/client/main.js' }, absWorkingDir: at('.').pathname, bundle: true, minify: true, write: false, target: 'es2022', charset: 'utf8',
    ...(local ? { format: 'iife' } : { format: 'esm', splitting: true, metafile: true, outdir: '/', chunkNames: '[name]-[hash]' }),
    define: { __LOCAL__: String(local), __TEST__: String(test), __TERRAIN_HASH__: JSON.stringify(hash(terrain)) }
  });
  if (local) return r.outputFiles[0].text;
  const files = r.outputFiles.map(f => ({ name: f.path.split('/').pop(), text: f.text })), entry = Object.entries(r.metafile.outputs).find(([k]) => k.endsWith('app.js'))[1];
  return { files, first: entry.imports.filter(i => i.kind === 'import-statement').map(i => i.path.split('/').pop()) };
}
rmSync(at(out), { recursive: true, force: true });
mkdirSync(at(`${out}site`), { recursive: true });

const { files, first } = await bundle(false), js = files.find(f => f.name === 'app.js').text;
for (const f of files) writeFileSync(at(`${out}site/${f.name}`), f.text);
writeFileSync(at(`${out}site/app.css`), css);
writeFileSync(at(`${out}site/terrain.bin`), terrain);
writeFileSync(at(`${out}site/favicon.svg`), icon);
writeFileSync(at(`${out}site/index.html`), fill(
  `<link rel="icon" href="/favicon.svg" type="image/svg+xml">\n  <link rel="stylesheet" href="/app.css?v=${hash(css)}">${first.map(n => `\n  <link rel="modulepreload" href="/${n}">`).join('')}`,
  `<script type="module" src="/app.js?v=${hash(js)}"></script>`));

const single = fill(
  `<link rel="icon" href="data:image/svg+xml;base64,${icon.toString('base64')}">\n  <style>${css}</style>`,
  `<script id="terrain-data" type="text/plain">${terrain.toString('base64')}</script>\n  <script>${(await bundle(true)).replace(/<\/script/gi, '<\\/script')}</script>`);
writeFileSync(at(`${out}真戦作戦盤.html`), single);
const zip = t => gzipSync(t).length;
console.log(`site (compressed): first visit ${zip(css) + [js, ...files.filter(f => first.includes(f.name)).map(f => f.text)].reduce((n, t) => n + zip(t), 0) + terrain.length}, picture reader ${files.filter(f => f.name !== 'app.js' && !first.includes(f.name)).reduce((n, f) => n + zip(f.text), 0)}  /  app.js ${js.length}, app.css ${css.length}, terrain ${terrain.length}  /  single file: ${Buffer.byteLength(single)}`);
