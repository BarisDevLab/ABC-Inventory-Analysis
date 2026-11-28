/* global document, window, location, DataTransfer, DragEvent, requestAnimationFrame, indexedDB, caches */
// Run against the local build or an explicitly configured Vercel preview.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { browserCall, classifyRequest, inspectHeaders } from './browser-review-security.mjs';
import { createServer } from 'node:net';
import { mkdir,mkdtemp,readFile,writeFile,readdir,rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
const root=process.cwd(),base=process.env.ABC_REVIEW_URL??'http://127.0.0.1:4175';
if(!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(base) && base!=='https://abc-inventory-analysis.vercel.app' && !/^https:\/\/abc-inventory-analysis-[a-z0-9-]+\.vercel\.app$/.test(base))throw new Error('Unexpected review origin');
const production=base.startsWith('https:');
const desktopOnly=process.env.ABC_REVIEW_DESKTOP_ONLY==='1';
const run=await mkdtemp(resolve(tmpdir(),'inventory-browser-review-'));
await mkdir(resolve(run,'downloads'));
const checks=[];
let errors=0, diagnostics=0, captures=0, checkpoint='startup', success=false;
const networkRecords=[];
let headers;
const assert=(condition,message)=>{if(!condition){checkpoint=message;throw new Error('Browser check failed');}checks.push(message);};
const port=await new Promise(done=>{const server=createServer();server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>done(port));});});
const browser=spawn(process.argv[2]??'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',[
  '--headless=new',...process.argv.slice(3),`--remote-debugging-port=${port}`,'--remote-debugging-address=127.0.0.1',
  `--user-data-dir=${resolve(run,'profile')}`,`--disk-cache-dir=${resolve(run,'cache')}`,`--crash-dumps-dir=${resolve(run,'crashes')}`,
  '--no-first-run','--no-default-browser-check','--disable-sync','--disable-background-networking','--disable-component-update','--disable-domain-reliability','--disable-breakpad',
  '--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication',
  ...(!production?['--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=localhost;127.0.0.1;[::1]']:[]),
  '--window-size=1440,1000','about:blank',
],{windowsHide:true,stdio:'ignore',env:{...process.env,TEMP:run,TMP:run,TMPDIR:run}});
const browserClosed=once(browser,'close').catch(()=>{errors++;});
let socket,session,id=0;const pending=new Map(),handlers=[];
function send(method,params={},sessionId=session){return new Promise((resolve,reject)=>{const requestId=++id;const timer=setTimeout(()=>{pending.delete(requestId);reject(new Error(`${method} timed out`));},30000);pending.set(requestId,{resolve,reject,timer});socket.send(JSON.stringify({id:requestId,method,params,...(sessionId?{sessionId}:{})}));});}
async function poll(fn,label,timeout=30000){const start=Date.now();while(Date.now()-start<timeout){try{const value=await fn();if(value)return value;}catch{ /* Retry while the browser is starting or navigating. */ }await delay(150);}throw new Error(`Timed out: ${label}`);}
async function evaluate(callback, values = [], returnByValue = true) {
  const { result: receiver } = await send('Runtime.evaluate', { expression: 'globalThis' });
  if (!receiver.objectId) throw new Error('Browser context unavailable');
  try {
    const response = await send('Runtime.callFunctionOn', browserCall(receiver.objectId, callback, values, returnByValue));
    if (response.exceptionDetails) throw new Error('Browser callback failed');
    if (!returnByValue && response.result.objectId) {
      await send('Runtime.releaseObject', { objectId: response.result.objectId });
      return true; // A matching DOM node is truthy without serializing it.
    }
    return response.result.value;
  } finally {
    await send('Runtime.releaseObject', { objectId: receiver.objectId }).catch(() => {});
  }
}
const wait = (callback, values = [], label = 'browser condition', timeout = 30000) =>
  poll(() => evaluate(callback, values, false), label, timeout).catch(error => {
    checkpoint = label;
    throw error;
  });
const click = text => evaluate(label => {
  const button = Array.from(document.querySelectorAll('button')).find(element =>
    (element.textContent.trim() === label || element.getAttribute('aria-label') === label)
      && !element.disabled && element.getBoundingClientRect().width);
  if (!button) throw new Error('Missing button');
  button.click();
}, [text]);
const clickSelector = selector => evaluate((selector) => (document.querySelector(selector).click()), [selector]);
const route = hash => evaluate(destination => { location.hash = destination; }, [hash]);
const set = (selector, value) => evaluate((target, nextValue) => {
  const input = document.querySelector(target);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, nextValue);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}, [selector, value]);
async function viewport(width,height,mobile=false){await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});await send('Emulation.setTouchEmulationEnabled',{enabled:mobile});await delay(500);}
async function screenshot(name, selector) {
  checkpoint = name;
  if (selector) {
    await evaluate(target => Array.from(document.querySelectorAll(target))
      .find(element => element.getBoundingClientRect().width).scrollIntoView({ block: 'start' }), [selector]);
  }
  await delay(400);
  const image = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  if (!image.data) throw new Error('Browser capture failed');
  captures++;
}
async function upload(path,selector='#inventory-file'){const {root:document}=await send('DOM.getDocument');const {nodeId}=await send('DOM.querySelector',{nodeId:document.nodeId,selector});await send('DOM.setFileInputFiles',{nodeId,files:[path]});}
async function download(name){await poll(async()=>{const files=await readdir(resolve(run,'downloads'));return files.includes(name);},name,45000);return readFile(resolve(run,'downloads',name));}
try {
  const version=await poll(async()=>{const response=await fetch(`http://127.0.0.1:${port}/json/version`);return response.json();},'browser startup');
  const debuggerUrl = new URL(version.webSocketDebuggerUrl);
  if (debuggerUrl.origin !== `ws://127.0.0.1:${port}` || debuggerUrl.username || debuggerUrl.password
    || debuggerUrl.search || debuggerUrl.hash || !/^\/devtools\/browser\/[0-9a-f-]+$/i.test(debuggerUrl.pathname)) {
    throw new Error('Unexpected debugger endpoint');
  }
  socket=new WebSocket(debuggerUrl);await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  socket.onmessage=event=>{const data=JSON.parse(event.data);if(data.id){const request=pending.get(data.id);if(request){clearTimeout(request.timer);pending.delete(data.id);data.error?request.reject(new Error('DevTools command failed')):request.resolve(data.result);}}else{for(const handler of handlers)handler(data);}};
  handlers.push(event=>{
    if(event.method==='Runtime.exceptionThrown')errors++;
    if(event.method==='Runtime.consoleAPICalled'&&event.params.type==='error')diagnostics++;
    if(event.method==='Network.loadingFailed')diagnostics++;
    if(event.method==='Target.attachedToTarget'){
      void (async()=>{
        try {
          await send('Network.enable',{},event.params.sessionId);
          await send('Runtime.enable',{},event.params.sessionId);
        } finally { await send('Runtime.runIfWaitingForDebugger',{},event.params.sessionId); }
      })().catch(()=>{errors++;});
    }
    if(event.method==='Network.requestWillBeSent'){
      networkRecords.push(classifyRequest(base, event.params.request));
    }
    if(event.method==='Network.responseReceived'&&event.params.type==='Document'&&!headers) {
      headers=inspectHeaders(event.params.response.headers);
    }
    if(event.method==='Fetch.requestPaused'){
      const url=event.params.request.url;
      const local=url.startsWith(base+'/')||/^(blob:|data:)/.test(url);
      void send(local?'Fetch.continueRequest':'Fetch.failRequest',{requestId:event.params.requestId,...(!local?{errorReason:'BlockedByClient'}:{})},event.sessionId).catch(()=>{});
      if(!local)errors++;
    }
  });
  await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:resolve(run,'downloads'),eventsEnabled:true},undefined);
  const target=await send('Target.createTarget',{url:'about:blank'},undefined);session=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true},undefined)).sessionId;
  await send('Page.enable');await send('Runtime.enable');await send('Network.enable');await send('Fetch.enable',{patterns:[{urlPattern:'http*',requestStage:'Request'}]});
  await send('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:true,flatten:true});
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.__cspViolationCount = 0; document.addEventListener("securitypolicyviolation", () => { window.__cspViolationCount++; });',
  });
  await viewport(1440,1000);await send('Page.navigate',{url:base});await wait(() => (document.querySelector('.upload-workspace')));
  assert(await evaluate(() => (document.querySelectorAll('[data-kpi]').length===0)),'First load has no automatic demo');
  assert(!networkRecords.some(record=>record.plotly),'Plotly not requested before analysis');await screenshot('01-desktop-empty');
  assert(!networkRecords.some(record=>record.excel),'ExcelJS not requested before file or report work');
  await route('analiz');
  await wait(() => (document.querySelector('h1').textContent==='ABC analizi'));
  await click('Örnek veriyle dene');await wait(() => (document.querySelector('.chart-container .plot-host')));await evaluate(() => (document.querySelector('.chart-container .plot-host').scrollIntoView({block:'center'})));await wait(() => (document.querySelector('.plot-host')?.data?.length===4), [], 'Pareto rendered');await evaluate(() => (document.querySelectorAll('.plot-host')[1].scrollIntoView({block:'center'})));await wait(() => (document.querySelectorAll('.plot-host.plot-loaded').length===2), [], 'Two charts rendered', 10000);
  assert(await evaluate(() => (document.querySelector('[data-kpi=total]').dataset.value==='304.000,00 TL')),'Demo total matches Python');await screenshot('02-desktop-dashboard','.dashboard-hero');await screenshot('03-desktop-pareto','.chart-container');
  for (const compact of [false, true]) {
    if (compact) await clickSelector('.pareto-panel .chart-toolbar input');
    await wait(expected => document.querySelector('.pareto-panel .plot-host').layout.height === expected, [compact ? 422 : 492]);
    assert(await evaluate(expectedUnit => {
      const plot = document.querySelector('.pareto-panel .plot-host');
      const [upper, lower] = [...plot.querySelectorAll('.shapelayer path')]
        .map(path => path.getBoundingClientRect()).sort((a, b) => a.top - b.top);
      const inside = (selector, frame) => [...plot.querySelectorAll(selector)].every(label => {
        const box = label.getBoundingClientRect();
        return box.left >= frame.left + 2 && box.right <= frame.right - 2 &&
          box.top >= frame.top + 2 && box.bottom <= frame.bottom - 2;
      });
      return upper.left === lower.left && upper.right === lower.right &&
        inside('.y2tick text', upper) && inside('.ytick text, .xtick text', lower) &&
        !plot.querySelector('.xzl, .spikeline, .ytitle') && !!plot.querySelector('.yzl') &&
        [...plot.querySelectorAll('.annotation-text')].some(label => label.textContent.endsWith(' · ' + expectedUnit));
    }, [compact ? 'Bin TL' : 'TL']), 'Signal widget borders, interior tick labels and idle grid are aligned');
  }
  await clickSelector('.pareto-panel .chart-toolbar input');
  await screenshot('03b-desktop-distribution','section[aria-labelledby="distribution-heading"]');await screenshot('03c-desktop-results','section[aria-labelledby="results-heading"]');await screenshot('03d-desktop-report','section[aria-labelledby="report-heading"]');
  await click('Dağılım grafiğini PNG indir');const donutPng=await download('abc_deger_dagilimi.png');assert(donutPng.readUInt32BE(16)===2880,'Distribution PNG download works');
  await evaluate(() => (document.querySelector('.group-filters input').click()));await wait(() => (document.querySelector('.plot-host').data[0].y.length===2));
  assert(await evaluate(() => (document.querySelector('.plot-host').data[1].y[0]>96&&document.querySelector('[data-kpi=total]').dataset.value==='304.000,00 TL')),'Filter preserves original cumulative shares and KPIs');
  assert(await evaluate(() => document.querySelector('.pareto-panel').dataset.paretoView === 'signal'), 'Signal is the default Pareto view');
  await set('.pareto-panel .range-controls input:first-of-type', 2);
  const pngName = 'abc_pareto_analizi.png';
  const pngs = [];
  for (const theme of ['light', 'dark']) {
    if (await evaluate(expected => document.documentElement.dataset.theme !== expected, [theme])) await clickSelector('.theme-toggle');
    for (const [index, view] of ['market', 'signal', 'rank'].entries()) {
      await evaluate(buttonIndex => document.querySelectorAll('.pareto-views button')[buttonIndex].click(), [index]);
      await wait((key, isDark) => {
        const node = document.querySelector('.pareto-panel .plot-host');
        const values = key === 'rank' ? node.data?.[0].x : node.data?.[0].y;
        return node.layout?.uirevision.includes(':' + key + ':') &&
          node.layout.paper_bgcolor === (isDark ? '#080a0e' : '#ffffff') &&
          values?.length === 2 &&
          node.querySelector('.barlayer .point path').style.fill.includes('pareto-fill');
      }, [view, theme === 'dark']);
      assert(await evaluate(() => {
        const inputs = document.querySelectorAll('.range-controls input');
        return !document.querySelector('.group-filters input').checked && inputs[0].value === '2' && inputs[1].value === '5';
      }), view + ' preserves the ABC filter and rank range');
      await wait(() => !document.querySelector('.pareto-export').disabled);
      await click('PNG indir');
      const image = await download(pngName);
      assert(image.readUInt32BE(16) === 2880 && image.readUInt32BE(20) === 1600 &&
        pngs.every(previous => !previous.equals(image)), view + ' exports its own PNG in ' + theme);
      pngs.push(image);
      await rm(resolve(run, 'downloads', pngName));
      if (view === 'signal') await screenshot('03e-signal-' + theme, '.chart-container');
    }
  }
  await evaluate(() => document.querySelectorAll('.pareto-views button')[1].click());
  await set('.pareto-panel .range-controls input:first-of-type', 1);
  await clickSelector('.theme-toggle');
  await click('Excel analiz raporunu indir');const report=await download('abc_stok_analiz_raporu.xlsx');assert(report[0]===0x50&&report[1]===0x4b,'Real worker Excel report downloads');
  await click('Boş Excel şablonu indir');await download('stok_sablonu.xlsx');assert(true,'Empty template downloads');
  await evaluate(() => (document.querySelector('nav a[href="#rehber"]').click()));await wait(() => (document.querySelectorAll('[role=tab]').length===5));await screenshot('04-desktop-guide','.page-hero');
  for(let index=1;index<5;index++){await evaluate((tabIndex) => (document.querySelectorAll('[role=tab]')[tabIndex].click()), [index]);await screenshot(`04b-guide-topic-${index}`,'.guide-tabs');}
  assert(await evaluate(() => (document.querySelector('[role=tabpanel]:not([hidden])').textContent.includes('Endüstri Mühendisliğinde Kullanımı'))),'Guide engineering content present');
  assert(await evaluate(() => {
    const panel = document.querySelector('[role=tabpanel]:not([hidden])').textContent;
    return ['Sinyal (varsayılan)', 'Piyasa', 'Sıralama'].every(label => panel.includes(label));
  }), 'Turkish guide documents all Pareto views');
  await click('Analiz paneline dön');await wait(() => (!document.querySelector('.page-hero').parentElement.hidden));assert(await evaluate(() => (document.querySelector('[data-kpi=total]').dataset.value==='304.000,00 TL')),'Guide return preserves analysis');
  await set('#target-a',90);await click('Hedefleri uygula');assert(await evaluate(() => (document.querySelector('[role=alert]').textContent.includes('Önceki geçerli hedefler'))),'Invalid targets retain previous settings');
  await set('#target-a',0);await set('#target-b',0);await set('#target-c',100);await click('Hedefleri uygula');await wait(() => (document.querySelector('[data-kpi=C]').dataset.value==='5'));
  assert(await evaluate(() => (document.querySelector('[data-kpi=a_share]').dataset.value==='%0,00')),'Valid targets recalculate through real analysis worker');
  await set('#target-a',80);await set('#target-b',15);await set('#target-c',5);await click('Hedefleri uygula');await wait(() => (document.querySelector('[data-kpi=A]').dataset.value==='3'));
  for(const name of ['csv-cp1254-semicolon.csv','xlsx-demo.xlsx']){await upload(resolve(root,'tests/fixtures/files',name));await wait((filename) => (document.querySelector('.file-name')?.textContent===filename), [name]);assert(await evaluate(() => (document.querySelector('[data-kpi=total]').dataset.value==='304.000,00 TL')),'Real file/worker upload: '+name);}
  const droppedCsv='Ürün;Yıllık Tüketim;Birim Fiyat (TL)\nSürüklenen parça;2;3';
  await evaluate((csv) => {const transfer=new DataTransfer();transfer.items.add(new File([csv],'drop.csv',{type:'text/csv'}));document.querySelector('.source-bar').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));return true;}, [droppedCsv]);
  await wait(() => (document.querySelector('.file-name')?.textContent==='drop.csv'));assert(await evaluate(() => (document.querySelector('[data-kpi=total]').dataset.value==='6,00 TL')),'Browser drop event uses real analysis worker');
  await upload(resolve(root,'tests/fixtures/files/xlsx-demo.xlsx'));await wait(() => (document.querySelector('.file-name')?.textContent==='xlsx-demo.xlsx'));
  await upload(resolve(root,'tests/fixtures/files/xlsx-corrupt.xlsx'));await wait(() => (document.querySelector('.notice.error')));assert(await evaluate(() => (document.querySelector('[data-kpi=total]').dataset.value==='304.000,00 TL')),'Corrupt Excel preserves prior valid analysis');
  const longFile=resolve(run,'sixty.csv');await writeFile(longFile,'Ürün;Yıllık Tüketim;Birim Fiyat (TL)\n'+Array.from({length:60},(_,i)=>`Uzun mühendislik ürün adı ${i+1};${60-i};12.5`).join('\n'));
  await upload(longFile);await wait(() => (document.querySelector('[data-kpi=products]').dataset.value==='60'));await wait(() => (document.querySelector('.group-filters input')));await evaluate(() => {const filter=document.querySelector('.group-filters input');if(!filter.checked)filter.click();document.querySelector('.chart-container').scrollIntoView({block:'start'});});await wait(() => (document.querySelector('.plot-host')?.data?.[0].y.length===60));
  assert(await evaluate(() => (document.querySelector('.table-scroll[aria-label="Ürün bazlı ABC sonuçları"] tbody').rows.length===50)),'Large table is paginated');await screenshot('05-desktop-sixty','.chart-container');
  await click('Yakınlaştır');await evaluate(() => (document.querySelector('.plot-host').scrollIntoView({block:'center'})));await delay(300);
  const dragPoint = (upper = false) => evaluate(useUpper => {
    const surfaces = [...document.querySelectorAll('.plot-host .nsewdrag')];
    const surface = useUpper
      ? surfaces.reduce((top, candidate) => candidate.getBoundingClientRect().top < top.getBoundingClientRect().top ? candidate : top)
      : surfaces[0];
    const b = surface.getBoundingClientRect();
    for (const [fx,fy] of [[.2,.3],[.18,.35],[.25,.38],[.22,.45],[.28,.25]]) {
      const x = b.x + b.width * fx, y = b.y + b.height * fy;
      if (document.elementFromPoint(x,y) === surface) return {x,y,w:b.width,h:b.height};
    }
    throw new Error('Could not find an unobscured plot drag surface');
  }, [upper]);
  async function drag(x1,y1,x2,y2) {
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:x1,y:y1});
    await send('Input.dispatchMouseEvent',{type:'mousePressed',x:x1,y:y1,button:'left',buttons:1,clickCount:1});
    await delay(50);
    for(let step=1;step<=8;step++){
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:x1+(x2-x1)*step/8,y:y1+(y2-y1)*step/8,button:'left',buttons:1});
      await delay(25);
    }
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:x2,y:y2,button:'left',clickCount:1});
  }
  let point=await dragPoint();
  await drag(point.x,point.y,point.x+point.w*.5,point.y+point.h*.3);
  await wait(() => (document.querySelector('.plot-host').layout.xaxis.range[1]-document.querySelector('.plot-host').layout.xaxis.range[0]<40), [], 'Real drag zoom', 8000);assert(true,'Real mouse selection zooms plot');
  const priorSpan=await evaluate(() => (document.querySelector('.plot-host').layout.xaxis.range[1]-document.querySelector('.plot-host').layout.xaxis.range[0]));
  point=await dragPoint();
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:point.x,y:point.y,deltaY:-150,deltaX:0});await wait((previousSpan) => (document.querySelector('.plot-host').layout.xaxis.range[1]-document.querySelector('.plot-host').layout.xaxis.range[0]<previousSpan), [priorSpan], 'Wheel zoom', 8000);assert(true,'Real mouse wheel zoom works');
  await click('Kaydır');await wait(() => (document.querySelector('.plot-host').layout.dragmode==='pan'));assert(await evaluate(() => (document.querySelector('.plot-host').layout.dragmode==='pan')),'Pan mode works');
  const oldLeft=await evaluate(() => (document.querySelector('.plot-host').layout.xaxis.range[0]));
  point=await dragPoint();
  await drag(point.x,point.y,point.x+point.w*.15,point.y);
  await wait((previousLeft) => (Math.abs(document.querySelector('.plot-host').layout.xaxis.range[0]-previousLeft)>.1), [oldLeft], 'Real drag pan', 8000);assert(true,'Real mouse drag pans plot');
  await click('Görünümü sıfırla');await wait(() => (document.querySelector('.plot-host').layout.xaxis.range[0]===-.6));assert(true,'Reset restores chart range');
  point = await dragPoint(true);
  await drag(point.x, point.y, point.x + point.w * .24, point.y);
  await wait(() => Math.abs(document.querySelector('.plot-host').layout.xaxis.range[0] + .6) > .1,
    [], 'Upper widget pans the shared product axis', 8000);
  assert(await evaluate(() => {
    const plot = document.querySelector('.plot-host');
    return plot._fullLayout.yaxis.anchor === 'x' && plot._fullLayout.yaxis2.anchor === 'x';
  }), 'Both Signal widgets use the same product axis during interaction');
  await click('Görünümü sıfırla');
  await wait(() => document.querySelector('.plot-host').layout.xaxis.range[0] === -.6);
  const bar=await evaluate(() => {const b=document.querySelector('.plot-host .barlayer .point path').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+Math.min(20,b.height/2)};});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:bar.x,y:bar.y});await wait(() => (document.querySelector('.plot-host .hoverlayer').textContent.includes('Yıllık tüketim miktarı')));assert(true,'Real hover shows Turkish quantity/price/value details');await screenshot('05b-desktop-tooltip');
  const performance = [];
  const heapMiB = async () => {
    await send('HeapProfiler.collectGarbage');
    const { usedSize } = await send('Runtime.getHeapUsage');
    return Math.round(usedSize / (1024 * 1024) * 10) / 10;
  };
  for(const count of [500,2000,5000,50000]){
    const performanceFile=resolve(run,`performance-${count}.csv`);await writeFile(performanceFile,'Ürün;Yıllık Tüketim;Birim Fiyat (TL)\n'+Array.from({length:count},(_,i)=>`Sentetik ürün ${i+1};${count-i};10`).join('\n'));
    const started = Date.now();
    await upload(performanceFile);
    await wait((expectedRows, expectedFirstValue, expectedWindow) => (document.querySelector('[data-kpi=products]').dataset.value.replaceAll('.','')===`${expectedRows}`&&document.querySelector('.plot-host')?.data?.[0].y[0]===expectedFirstValue&&document.querySelector('.plot-host .barlayer').querySelectorAll('.point path').length===expectedWindow), [count, count*10, Math.min(500,count)], `Render ${count} products`, 60000);
    await evaluate(() => (new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))));
    assert(true,`${count} products are counted and the visible Pareto window is capped at 500`);
    const loadMs = Date.now() - started;
    const beforeMiB = await heapMiB();
    const switchMs = [];
    for (const view of ['market', 'rank', 'signal', 'rank', 'market', 'signal']) {
      const elapsed = await evaluate(async (key, buttonIndex) => {
        const plot = document.querySelector('.pareto-panel .plot-host');
        const startedAt = window.performance.now();
        document.querySelectorAll('.pareto-views button')[buttonIndex].click();
        for (let frame = 0; frame < 180; frame++) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          if (plot.layout?.uirevision.includes(':' + key + ':') &&
            plot.querySelector('.barlayer .point path')?.style.fill.includes('pareto-fill')) {
            await new Promise(resolve => requestAnimationFrame(resolve));
            return Math.round(window.performance.now() - startedAt);
          }
        }
        return -1;
      }, [view, ['market', 'signal', 'rank'].indexOf(view)]);
      assert(elapsed >= 0, 'View switch completes with gradients at ' + count + ' products');
      switchMs.push(elapsed);
    }
    performance.push({ products: count, loadMs, switchMs, heapMiB: [beforeMiB, await heapMiB()] });
    await screenshot(`05c-desktop-${count}`,'.chart-container');
  }
  await upload(longFile);await wait(() => (document.querySelector('[data-kpi=products]').dataset.value==='60'&&document.querySelector('.plot-host').data[0].y.length===60));
  if(!desktopOnly) for(const [width,height,label] of [[820,1180,'tablet'],[390,844,'mobile'],[360,800,'small-mobile']]){
    await viewport(width,height,true);await screenshot(`06-${label}-dashboard`,'.dashboard-hero');
    assert(await evaluate(() => (document.documentElement.scrollWidth<=window.innerWidth+1)),`${label}: no horizontal page overflow`);
    const compact=await evaluate(() => (document.querySelector('.chart-toolbar label input').checked));if(!compact)await evaluate(() => (document.querySelector('.chart-toolbar label input').click()));
    await screenshot(`07-${label}-pareto`,'.chart-container');
    if(label==='mobile'){await screenshot('07b-mobile-distribution','section[aria-labelledby="distribution-heading"]');await screenshot('07c-mobile-results','section[aria-labelledby="results-heading"]');await screenshot('07d-mobile-report','section[aria-labelledby="report-heading"]');}
    await click('☰');assert(await evaluate(() => (document.querySelector('.menu-toggle').getAttribute('aria-expanded')==='true')),`${label}: mobile navigation opens`);await screenshot(`08-${label}-menu`);
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    assert(await evaluate(() => (document.querySelector('.menu-toggle').getAttribute('aria-expanded')==='false'&&document.activeElement.classList.contains('menu-toggle'))),`${label}: Escape closes menu and restores focus`);
    await click('☰');await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert(await evaluate(() => (document.activeElement.closest('#sidebar')!==null)),`${label}: keyboard focus remains in open navigation`);
    await evaluate(() => (document.querySelector('nav a[href="#rehber"]').click()));await wait(() => (document.querySelector('[role=tablist]')));await screenshot(`09-${label}-guide`,'.guide-tabs');assert(await evaluate(() => (document.documentElement.scrollWidth<=window.innerWidth+1)),`${label}: guide has no page overflow`);await click('Analiz paneline dön');
    await wait(() => (document.querySelector('.chart-container').checkVisibility()));
    await evaluate(() => (document.querySelector('.chart-container').scrollIntoView({block:'start'})));
    await wait(() => (document.querySelector('.plot-host')?.data?.length===4));
  }
  await viewport(1440,1000);const tiny=resolve(run,'tiny.csv');await writeFile(tiny,'Ürün;Yıllık Tüketim;Birim Fiyat (TL)\nHassas parça;1;2e-300\nİkinci;1;4e-301');await upload(tiny);await wait(() => (document.querySelector('[data-kpi=products]').dataset.value==='2'));
  await wait(() => (document.querySelector('.plot-host').data[0].y[0]===2e-300));assert(await evaluate(() => (document.querySelector('.plot-host').data[0].customdata[0][2]!=='0,00')),'Tiny values retain nonzero tooltip');await screenshot('10-desktop-tiny','.chart-container');
  const markup=resolve(run,'literal-name.csv');await writeFile(markup,'Ürün;Yıllık Tüketim;Birim Fiyat (TL)\n<b>Örnek ürün</b>;1;10');await upload(markup);await wait(() => (document.querySelector('[data-kpi=products]').dataset.value==='1'));
  assert(await evaluate(() => (document.body.textContent.includes('<b>Örnek ürün</b>')&&!Array.from(document.querySelectorAll('b')).some(el=>el.textContent==='Örnek ürün'))),'User product markup is text, not executable DOM');
  await click('Analizi temizle');assert(await evaluate(() => (document.querySelectorAll('[data-kpi]').length===0)),'Clear returns to empty state');

  if (base !== 'https://abc-inventory-analysis.vercel.app') {
    const select = (selector, value) => evaluate((target, nextValue) => {
      const dropdown = document.querySelector(target);
      dropdown.value = nextValue;
      dropdown.dispatchEvent(new Event('change',{bubbles:true}));
    }, [selector, value]);
    const waitForTotal = value => wait(expected => document.querySelector('[data-kpi=total]')?.dataset.value === expected, [value]);
    const comparison = '#comparison-heading + details';
    const library = '#library-heading + details';
    const history = library + ' + details';

    await upload(resolve(root,'tests/fixtures/files/xlsx-first-sheet-only.xlsx'));
    await waitForTotal('304.000,00 TL');
    await select('.inventory-editor select','1');
    await wait(() => (document.querySelector('.inventory-editor tbody').textContent.includes('Yanlış sayfa')));
    await click('Eşleştirmeyi analiz et');
    await waitForTotal('100.000.000,00 TL');
    assert(true,'Excel worksheet selection calculates the chosen sheet in the worker');

    const current = resolve(run,'guncel-donem.csv');
    await writeFile(current,'Güncel dönem raporu\nUnit Price;SKU;Product;Quantity\n1.234;002;Yeni motor;1\n1;001;Vida;15\n1;004;Giren;5');
    await upload(current);
    await wait(() => (document.querySelector('.inventory-editor tbody')?.textContent.includes('Unit Price')));
    await set('.inventory-editor input[type=number]',2);
    await click('Başlık satırını uygula');
    await wait(() => (!document.querySelector('.inventory-editor button.primary').disabled));
    await click('Eşleştirmeyi analiz et');
    await waitForTotal('21,23 TL');
    assert(await evaluate(() => (document.querySelector('.inventory-warning').textContent.includes('1 belirsiz sayı'))),'Ambiguous decimals are reported beside the custom header and mapping');
    await select('.inventory-editor select:has(option[value=tr])','tr');
    await click('Eşleştirmeyi analiz et');
    await waitForTotal('1.254,00 TL');
    assert(await evaluate(() => (document.querySelector('#results-heading').closest('section').textContent.includes('002'))),'Explicit locale reanalysis retains the SKU');

    const previous = resolve(run,'onceki-donem.csv');
    await writeFile(previous,'Ürün;Yıllık Tüketim;Birim Fiyat (TL);SKU\nVida;80;1;001\nEski motor;15;1;002\nÇıkan;5;1;003');
    await route('donemsel-karsilastirma');
    await wait(() => (document.querySelector('#comparison-heading')?.textContent==='Dönemsel karşılaştırma'));
    await upload(previous,comparison+' input[type=file]');
    await wait((selector) => (document.querySelector(`${selector} .inventory-editor button.primary`)?.disabled===false), [comparison]);
    await clickSelector(comparison+' .inventory-editor button.primary');
    await wait((selector) => (document.querySelector(`${selector} > p:last-of-type`).textContent.includes('onceki-donem.csv')), [comparison]);
    await click('Dönemleri karşılaştır');
    await wait((selector) => (document.querySelector(`${selector}`).textContent.includes('2 sınıf değiştiren · 1 eklenen · 1 çıkarılan')), [comparison]);
    assert(await evaluate((selector) => (document.querySelector(`${selector}`).textContent.includes('1.154,00 TL')), [comparison]),'Period comparison shows monetary deltas, additions, removals, and SKU transitions');
    await screenshot('11-period-comparison',comparison);

    await route('senaryo');
    await wait(() => (document.querySelector('#comparison-heading')?.textContent==='Senaryo analizi'));
    await set(comparison+' + details label:nth-child(1) input',0);
    await set(comparison+' + details label:nth-child(2) input',0);
    await click('Eşikleri karşılaştır');
    await wait((selector) => (document.querySelector(`${selector} + details`).textContent.includes('1 ürünün sınıfı değişiyor')), [comparison]);
    assert(await evaluate(() => document.querySelector('[data-kpi=total]')?.dataset.value === '1.254,00 TL'),'Scenario leaves the primary dashboard unchanged');

    if(!desktopOnly){
      await viewport(390,844,true);
      assert(await evaluate(() => (document.documentElement.scrollWidth<=window.innerWidth+1)),'Expanded inventory modules fit the mobile viewport');
      await viewport(1440,1000);
    }
    await route('analiz-gecmisi');
    await wait(() => (document.querySelector('#library-heading')));
    await clickSelector(library+' summary');
    await click('JSON analiz paketini indir');
    const json = JSON.parse(await download('abc-analiz-paketi.json'));
    assert(json.version===1&&json.rows[0][3]==='002','Downloaded JSON contains the recomputable, versioned SKU analysis');
    assert(await evaluate(() => (indexedDB.databases().then(items=>!items.some(item=>item.name==='abc-inventory-user-history')))),'Ordinary imports, comparisons and JSON download never persist a history database');
    await clickSelector(history+' summary');
    await wait((selector) => (document.querySelector(`${selector}`).textContent.includes('Henüz kayıtlı analiz yok.')), [history]);
    await click('Analizi geçmişe kaydet');
    await wait(() => (document.querySelector('.inventory-history li')?.textContent.includes('guncel-donem.csv')));
    await send('Page.reload');
    await wait(() => (document.querySelector('#library-heading')));
    await clickSelector(history+' summary');
    await wait(() => (document.querySelector('.inventory-history li')));
    await click('Aç');
    await waitForTotal('1.254,00 TL');
    assert(true,'Explicitly saved analysis restores after browser reload');
    await click('Tüm geçmişi sil');
    await click('Silme işlemini onayla');
    await wait((selector) => (document.querySelector(`${selector}`).textContent.includes('Henüz kayıtlı analiz yok.')), [history]);
    assert(await evaluate(() => (indexedDB.databases().then(items=>!items.some(item=>item.name==='abc-inventory-user-history')))),'Clearing history deletes the database and refreshing the list does not recreate it');
    await clickSelector(library+' summary');
    await upload(resolve(run,'downloads','abc-analiz-paketi.json'),library+' input[type=file]');
    await waitForTotal('1.254,00 TL');
    assert(true,'JSON import recalculates the saved analysis through the real worker');
    await send('Page.reload');
    await wait(() => (document.querySelector('#library-heading')));
    await clickSelector(history+' summary');
    await wait((selector) => (document.querySelector(`${selector}`).textContent.includes('Henüz kayıtlı analiz yok.')), [history]);
    assert(await evaluate(() => (document.querySelectorAll('[data-kpi]').length===0)),'History deletion and default non-persistence survive browser reload');

    await clickSelector(library+' summary');
    await upload(resolve(run,'downloads','abc-analiz-paketi.json'),library+' input[type=file]');
    await waitForTotal('1.254,00 TL');
    await route('stok-karar-destegi');
    await wait(() => (document.querySelector('.inventory-panel:not([hidden]) textarea')));
    const field = (name, value) => set(`.inventory-panel:not([hidden]) [name=${name}]`,value);
    const metric = async value => {
      await click('Hesapla');
      await wait((expected) => (document.querySelector('.inventory-panel:not([hidden]) .inventory-results')?.textContent.includes(expected)), [value]);
    };
    await field('demand','002;10;10');
    await field('maxX','0,25');await field('maxY','0,75');
    await metric('10,00');
    await click('ABC-XYZ');
    assert(await evaluate(() => (document.querySelector('.inventory-cell-detail').textContent.includes('Yeni motor · 002'))),'XYZ demand merges with loaded ABC inventory by SKU');
    await route('stok-optimizasyonu');
    await wait(() => (document.querySelector('.inventory-panel:not([hidden]) [name=ordering]')));
    await field('demand','1000');await field('ordering','40');await field('holding','2');
    await metric('200,00 adet');
    await wait(() => (document.querySelector('.inventory-panel:not([hidden]) .plot-host')));
    await evaluate(() => (document.querySelector('.inventory-panel:not([hidden]) .plot-host').scrollIntoView({block:'center'})));
    await wait(() => (document.querySelector('.inventory-panel:not([hidden]) .plot-host')?.data?.length===3));
    assert(true,'EOQ optimum and all three cost curves render');
    await click('ROP');
    await field('demand','7,5');await field('lead','2,5');await field('safety','3');
    await metric('21,75 adet');
    assert(true,'Reorder point preserves fractional inputs and adds safety stock');
    await click('Emniyet stoku');
    await select('.inventory-panel:not([hidden]) select','empirical');
    await field('service','90');await field('leadDemand','0;10;10;30');
    await metric('17,50 adet');
    assert(true,'Safety stock uses the selected empirical model');
    await route('fsn-ved');
    await wait(() => (document.querySelector('.inventory-panel:not([hidden]) textarea')));
    await field('movement','Parça;1;0');await field('threshold','50');
    await metric('50,00');
    assert(true,'FSN classifies the known movement frequency');
    await click('VED');
    await field('items','Parça;düşük;yüksek;Güvenlik');
    await metric('V · Hayati');
    assert(true,'VED uses the highest criticality impact');
    await route('maliyet-simulasyonu');
    await wait(() => (document.querySelector('.inventory-panel:not([hidden]) [name=policies]')));
    await field('demand','3;4;7;2');await field('initial','2');await field('lead','1');
    await field('order','2');await field('holding','1');await field('shortage','3');
    await field('policies','Sabit parti;Q;2;5\nHedef stok;R;2;8');
    await field('demandFactors','0');
    await metric('29,00');
    assert(await evaluate(() => (document.querySelector('.inventory-panel:not([hidden]) .inventory-results').textContent.includes('25,00'))),'Cost simulation and sensitivity match the known outputs');
    await select('.preferences select','en');
    await wait(() => (document.documentElement.lang==='en'&&document.querySelector('.inventory-panel:not([hidden]) .inventory-results').textContent.includes('Policy comparison')));
    if(await evaluate(() => (document.documentElement.dataset.theme==='light')))await clickSelector('.theme-toggle');
    assert(await evaluate(() => (document.documentElement.dataset.theme==='dark')),'English results and dark theme preserve the simulation');
    if(!desktopOnly){
      await viewport(390,844,true);
      for (const hash of ['genel-bakis','analiz','stok-karar-destegi','donemsel-karsilastirma','senaryo','stok-optimizasyonu','fsn-ved','maliyet-simulasyonu','analiz-gecmisi','rehber']) {
        await route(hash);
        await wait((destination) => (document.querySelector('nav a[aria-current=page]')?.hash===`#${destination}`&&[...document.querySelectorAll('main h1')].some(heading=>heading.checkVisibility())), [hash]);
        assert(await evaluate(() => (document.documentElement.scrollWidth<=window.innerWidth+1)),`${hash}: mobile page fits in English dark mode`);
      }
      await screenshot('12-mobile-guide-en-dark','.guide-tabs');
    }

  }
  assert(errors===0,'No page runtime errors or blocked application requests');
  const httpRecords=networkRecords.filter(record=>record.http);
  assert(httpRecords.every(record=>record.sameOrigin),'No external page requests');
  assert(!networkRecords.some(record=>record.oldExcel),'Old prebuilt ExcelJS bundle was never requested');
  assert(await evaluate(() => window.__cspViolationCount === 0),'No CSP violations during real interaction and downloads');
  assert(httpRecords.every(record=>record.readOnly),'No HTTP request bodies or upload methods in page and workers');
  assert(httpRecords.every(record=>record.staticResource),'Only static resource URLs without query payloads requested');
  assert(headers?.standard,'Security response headers delivered to real browser');
  if(!production){
    assert(headers?.crossOrigin,'Cross-origin protections apply to the production build');
    assert(await evaluate(() => (Object.keys(localStorage).every(key=>['abc:language','abc:theme'].includes(key))&&sessionStorage.length===0&&document.cookie==='')),'Only non-inventory preferences persist outside IndexedDB');
    assert(await evaluate(() => (Promise.all([caches.keys(),navigator.serviceWorker.getRegistrations(),indexedDB.databases()]).then(groups=>groups.every(entries=>entries.length===0)))),'No cache, service worker registration or history database remains');
  }
  console.log(JSON.stringify({ paretoPerformance: performance }));
  success=true;
} catch {
  // DevTools errors can contain URLs, page content and local file paths.
  console.error('Browser review failed at a harness checkpoint.');
} finally {
  if(socket?.readyState===1){
    try{await send('Browser.close',{},undefined);}catch{ /* The browser may already have exited. */ }
    socket.close();
  }
  browser.kill();
  await browserClosed;
  await rm(run,{recursive:true,force:true});
  console.log(JSON.stringify({success,checks:checks.length,errors,diagnostics,captures,
    httpRequests:networkRecords.filter(record=>record.http).length,
    ...(success ? {} : { checkpoint })},null,2));
  process.exitCode=success?0:1;
}
