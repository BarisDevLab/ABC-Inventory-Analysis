import { browserCall, classifyRequest, inspectHeaders } from './browser-review-security.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import ExcelJS from '../src/generated/exceljs-browser.cjs';

const manifest = JSON.parse(readFileSync('dist/.vite/manifest.json', 'utf8'));
const excel = Object.keys(manifest).filter(key => manifest[key].name === 'exceljs-browser');
const plotly = Object.keys(manifest).filter(key => manifest[key].name === 'plotly-basic.min');
assert.equal(excel.length, 1, 'the two workers share one ExcelJS asset');
assert.equal(plotly.length, 1, 'there is one Plotly asset');
function imports(key, edge) {
  const visited = new Set();
  const queue = [key];
  while (queue.length) {
    const next = queue.pop();
    if (visited.has(next)) continue;
    visited.add(next);
    queue.push(...(manifest[next][edge] ?? []));
    if (edge === 'dynamicImports') queue.push(...(manifest[next].imports ?? []));
  }
  visited.delete(key);
  return visited;
}
const analysisWorker = 'src/processing/analysis.worker.ts';
const excelWorker = 'src/export/excel.worker.ts';
for (const key of ['index.html', analysisWorker, excelWorker]) {
  assert(!imports(key, 'imports').has(excel[0]), 'ExcelJS stays off the static import graph');
  assert(!imports(key, 'imports').has(plotly[0]), 'Plotly stays off the static import graph');
}
assert(imports('index.html', 'dynamicImports').has(plotly[0]));
for (const key of [analysisWorker, excelWorker]) {
  assert(imports(key, 'dynamicImports').has(excel[0]), 'each worker resolves to the shared ExcelJS chunk');
}

async function request(key, data) {
  const entry = pathToFileURL(resolve('dist', manifest[key].file)).href;
  // Adapt only the Web Worker message surface. Run the emitted ESM without a DOM.
  const bootstrap = `
    import { parentPort, workerData } from 'node:worker_threads';
    globalThis.self = globalThis;
    globalThis.importScripts = () => { throw new Error('Expected an ESM worker'); };
    globalThis.postMessage = (message, transfer) => parentPort.postMessage(message, transfer);
    await import(workerData);
    parentPort.on('message', data => globalThis.onmessage({ data, origin: '', source: null, isTrusted: true, ports: [] }));
  `;
  const worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(bootstrap)), { workerData: entry });
  try {
    return await new Promise((done, reject) => {
      worker.once('message', done);
      worker.once('error', reject);
      worker.once('exit', code => reject(new Error('Worker exited before responding: ' + code)));
      worker.postMessage(data);
    });
  } finally {
    await worker.terminate();
  }
}
const targets = { a: 80, b: 15, c: 5 };
for (const filename of ['csv-utf-8-comma.csv', 'xlsx-demo.xlsx']) {
  const file = readFileSync('tests/fixtures/files/' + filename);
  const result = await request(analysisWorker, { kind: 'file', bytes: Uint8Array.from(file).buffer, name: filename, targets, configuration: { sheet: 0, header: 1, numbers: 'auto' }, intent: 'open' });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.result.result.analysis.total, 304000);
}
// Ordinary two-cell merges, one over the app's count budget. Even with a
// missing guard this fixture remains small and does not exhaust memory.
const workbook = new ExcelJS.Workbook();
const sheet = workbook.addWorksheet('Synthetic');
sheet.addRows([['Ürün', 'Yıllık Tüketim', 'Birim Fiyat (TL)'], ['Sentetik ürün', 2, 3]]);
for (let row = 1; row <= 2049; row++) sheet.mergeCells(row, 5, row, 6);
const requestMergeFixture = async () => request(analysisWorker, {
  kind: 'file',
  bytes: Uint8Array.from(await workbook.xlsx.writeBuffer()).buffer,
  name: 'synthetic-merge-budget.xlsx',
  targets,
  configuration: { sheet: 0, header: 1, numbers: 'auto' },
  intent: 'open',
});
const rejected = await requestMergeFixture();
assert.equal(rejected.ok, false, 'the real browser bundle rejects a workbook over the merge-count budget');
assert.equal(typeof rejected.message, 'string');
sheet.unMergeCells('E2049:F2049');
const accepted = await requestMergeFixture();
assert.equal(accepted.ok, true, accepted.message);
assert.equal(accepted.result.result.analysis.total, 6);
console.log('Production analysis worker: merge-count budget verified with bounded synthetic XLSX.');

const template = await request(excelWorker, { kind: 'template' });
assert.equal(template.ok, true, template.message);
assert.equal(new DataView(template.buffer).getUint32(0), 0x504b0304);
console.log('Production module workers: CSV, XLSX, template and lazy asset graph verified.');

const marker = 'synthetic-private-marker';
const callback = value => value;
const call = browserCall('receiver', callback, [marker]);
assert(!call.functionDeclaration.includes(marker));
assert.deepEqual(call.arguments, [{ value: marker }]);

const origin = 'https://test.example';
const event = classifyRequest(origin, { url: origin + '/assets/example.js?q=' + marker, method: 'POST', postData: marker });
assert(event.sameOrigin && !event.readOnly && !event.staticResource);
assert(!JSON.stringify(event).includes(marker));
const headers = inspectHeaders({ 'set-cookie': marker, 'authorization': marker });
assert.deepEqual(headers, { standard: false, crossOrigin: false });
assert(!JSON.stringify(headers).includes(marker));
console.log('Browser review: call arguments remain separate and network diagnostics contain only classifications.');
