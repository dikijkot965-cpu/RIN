import { readFile, writeFile, mkdir } from 'node:fs/promises';
const worker = await readFile(new URL('../src/worker.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const bundle = worker.replace('__RIN_HTML__', JSON.stringify(html));
if (bundle.includes('__RIN_HTML__')) throw new Error('HTML placeholder not replaced');
await mkdir(new URL('../dist/', import.meta.url), { recursive: true });
await writeFile(new URL('../dist/worker.js', import.meta.url), bundle);
console.log('RIN bundle built');
