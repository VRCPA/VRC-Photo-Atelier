#!/usr/bin/env node
'use strict';
// Runs the project's actual ORT-Web in its own Electron renderer, never VRChat.
// Models and report remain outside the repository. No synthetic quality claims.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function compare(a, b, dims) {
  if (a.length !== b.length || dims.length !== 4 || dims[0] !== 1 || a.length !== dims.reduce((x, y) => x * y, 1)) throw Error('Output shape mismatch');
  let maxAbsError = 0, equal = 0;
  const pixels = dims[2] * dims[3], classes = dims[1];
  for (let p = 0; p < pixels; p++) {
    let ca = 0, cb = 0;
    for (let c = 0; c < classes; c++) {
      const i = c * pixels + p;
      if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) throw Error('Non-finite logits');
      maxAbsError = Math.max(maxAbsError, Math.abs(a[i] - b[i]));
      if (a[i] > a[ca * pixels + p]) ca = c;
      if (b[i] > b[cb * pixels + p]) cb = c;
    }
    if (ca === cb) equal++;
  }
  return { maxAbsError, classAgreement: equal / pixels };
}

function parse(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!['--model', '--spec', '--images', '--report', '--runs', '--threads'].includes(key) || !argv[i + 1]) throw Error(`Unknown/incomplete option ${key}`);
    options[key.slice(2)] = argv[++i];
  }
  for (const key of ['model', 'spec', 'report']) if (!options[key]) throw Error(`Missing --${key}`);
  options.runs = Number(options.runs || 5);
  options.threads = Number(options.threads || 4);
  if (![options.runs, options.threads].every(n => Number.isInteger(n) && n > 0 && n <= 64)) throw Error('runs/threads must be integers from 1 to 64');
  for (const key of ['model', 'report']) {
    const rel = path.relative(path.resolve(__dirname, '..'), path.resolve(options[key]));
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) throw Error('Model and report must be outside repository');
  }
  return options;
}

async function electronMain(options) {
  const { app, BrowserWindow } = require('electron');
  const http = require('node:http');
  await app.whenReady();
  const spec = JSON.parse(fs.readFileSync(options.spec, 'utf8'));
  const version = JSON.parse(fs.readFileSync(path.join(__dirname, '../node_modules/onnxruntime-web/package.json'), 'utf8')).version;
  if (!/^1\.22\./.test(version)) throw Error(`Expected ORT-Web 1.22, found ${version}`);
  const images = options.images ? JSON.parse(fs.readFileSync(options.images, 'utf8')) : [];
  if (!Array.isArray(images) || images.some(x => !x.path || !x.rights || !x.category)) throw Error('Images require path, rights and category provenance');
  const modelPath = path.resolve(options.model);
  const modelHash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(modelPath)) modelHash.update(chunk);
  const hash = modelHash.digest('hex');
  if (spec.sha256 && hash !== spec.sha256) throw Error('Model does not match export manifest SHA-256');
  if (!Array.isArray(spec.inputShape) || spec.inputShape.length !== 4 || spec.inputShape[0] !== 1 || spec.inputShape[1] !== 3 || !spec.inputShape.every(n => Number.isInteger(n) && n > 0)) throw Error('Expected fixed NCHW input shape');
  if (![spec.mean, spec.std].every(x => Array.isArray(x) && x.length === 3 && x.every(Number.isFinite)) || spec.std.some(n => n <= 0)) throw Error('Invalid normalization');
  const dist = path.join(__dirname, '../node_modules/onnxruntime-web/dist');
  const page = `<!doctype html><meta charset="utf-8"><script src="/ort.webgpu.min.js"></script><script>
  const spec=${JSON.stringify(spec).replace(/</g, '\\u003c')}, options=${JSON.stringify({ runs: options.runs, threads: options.threads })}, imageCount=${images.length};
  const compare=${compare.toString()};
  async function input(index) {
    const [n,c,h,w]=spec.inputShape, data=new Float32Array(n*c*h*w);
    if(index<0) { for(let i=0;i<data.length;i++) data[i]=Math.sin(i*.017); return data; }
    const img=new Image(); img.src='/image/'+index; await img.decode();
    const canvas=document.createElement('canvas'); canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0,w,h);
    const rgba=ctx.getImageData(0,0,w,h).data;
    for(let p=0;p<w*h;p++)for(let c=0;c<3;c++)data[c*w*h+p]=(rgba[p*4+c]/255-spec.mean[c])/spec.std[c];
    return data;
  }
  async function run() {
    ort.env.wasm.wasmPaths='/';ort.env.wasm.numThreads=options.threads;
    const report={crossOriginIsolated,requestedWasmThreads:options.threads,hardwareConcurrency:navigator.hardwareConcurrency,
      webGpuAvailable:!!navigator.gpu,inputs:[],gpuMemoryPeakBytes:null,
      memoryLimitations:'WebGPU exposes no portable VRAM counter; renderer JS heap samples exclude WASM/GPU allocations.'};
    if(navigator.gpu){const adapter=await navigator.gpu.requestAdapter();report.adapter=adapter?.info || null;}
    const model=await (await fetch('/model')).arrayBuffer();
    const outputs=[];
    for(const ep of ['wasm','webgpu']){
      let session;
      try {
        const started=performance.now();session=await ort.InferenceSession.create(model.slice(0),{executionProviders:[ep]});
        report[ep]={loadMs:performance.now()-started,images:[]};
        for(let index=imageCount?0:-1;index<(imageCount||0);index++){
          const data=await input(index), tensor=new ort.Tensor('float32',data,spec.inputShape),times=[];
          let result;
          for(let run=0;run<options.runs+1;run++){
            const t=performance.now(); const map=await session.run({[session.inputNames[0]]:tensor});
            const current=map[session.outputNames[0]];
            const values=await current.getData();
            if(run===0)result={data:Float32Array.from(values),dims:current.dims};else times.push(performance.now()-t);
            for(const value of Object.values(map))value.dispose();
          }
          tensor.dispose();
          if(result.dims[1]!==spec.classes)throw Error('Unexpected number of classes');
          const row={index,timesMs:times,meanMs:times.reduce((a,b)=>a+b,0)/times.length,outputShape:result.dims,
            jsHeapBytes:performance.memory?.usedJSHeapSize??null};
          if(ep==='wasm')outputs.push(result);else {
            const cpu=outputs[imageCount?index:0];
            if(JSON.stringify(cpu.dims)!==JSON.stringify(result.dims))throw Error('CPU/WebGPU output dimensions differ');
            row.parity=compare(cpu.data,result.data,result.dims);
          }
          report[ep].images.push(row);
        }
      }catch(e){report[ep]={error:String(e)};}finally{await session?.release();}
    }
    report.syntheticInputOnly=!imageCount;report.preferGpu=false;
    report.preferGpuDecision='Manual release gate: review all real-image parity, timing and visual quality; never auto-enable GPU from synthetic input.';
    await fetch('/result',{method:'POST',body:JSON.stringify(report)});
  }
  run().catch(e=>fetch('/result',{method:'POST',body:JSON.stringify({error:String(e)})}));
  </script>`;
  let win, done = false, peakWorkingSetKB = 0, baselineWorkingSetKB = null;
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    if (req.url === '/result' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) { body += chunk; if (body.length > 10e6) { res.writeHead(413).end(); return; } }
      const report = { date: new Date().toISOString(), ortVersion: version, electronVersion: process.versions.electron,
        model: { file: path.basename(modelPath), size: fs.statSync(modelPath).size, mb: fs.statSync(modelPath).size / 1048576, sha256: hash },
        spec, images, rendererPeakWorkingSetKB: peakWorkingSetKB,
        rendererWorkingSetDeltaKB: baselineWorkingSetKB === null ? null : peakWorkingSetKB - baselineWorkingSetKB,
        memorySamplingIntervalMs: 50, ...JSON.parse(body) };
      fs.writeFileSync(options.report, JSON.stringify(report, null, 2) + '\n');
      done = true; res.end('ok'); setTimeout(() => app.exit(report.error || report.wasm?.error || report.webgpu?.error ? 1 : 0), 100); return;
    }
    if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); res.end(page); return; }
    let file;
    if (req.url === '/model') file = modelPath;
    else if (/^\/image\/\d+$/.test(req.url)) file = images[Number(req.url.slice(7))]?.path;
    else if (/^\/[a-zA-Z0-9_.-]+\.(wasm|mjs|js)$/.test(req.url)) file = path.join(dist, req.url.slice(1));
    if (!file || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
    res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : /\.(mjs|js)$/.test(file) ? 'text/javascript' : 'application/octet-stream');
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } });
  const sample = setInterval(() => {
    try {
      const metric = app.getAppMetrics().find(x => x.pid === win.webContents.getOSProcessId());
      if (metric) {
        baselineWorkingSetKB ??= metric.memory.workingSetSize;
        peakWorkingSetKB = Math.max(peakWorkingSetKB, metric.memory.workingSetSize);
      }
    } catch {}
  }, 50);
  const timeout = setTimeout(() => { console.error('Benchmark timeout (15 minutes)'); app.exit(1); }, 900000);
  app.on('will-quit', () => { clearInterval(sample); clearTimeout(timeout); server.close(); });
  win.webContents.on('render-process-gone', (_event, detail) => { if (!done) { console.error(detail); app.exit(1); } });
  await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
}

if (process.argv.includes('--self-test')) {
  const assert = require('node:assert/strict');
  assert.deepEqual(compare([1, 0, 0, 1], [1, 0, 0, 1], [1, 2, 1, 2]), { maxAbsError: 0, classAgreement: 1 });
  assert.deepEqual(compare([1, 0, 0, 1], [0, 1, 1, 0], [1, 2, 1, 2]), { maxAbsError: 1, classAgreement: 0 });
  assert.throws(() => compare([NaN], [0], [1, 1, 1, 1]), /Non-finite/);
  assert.throws(() => compare([0], [0, 1], [1, 1, 1, 1]), /shape/);
  assert.throws(() => parse(['--model', 'public/models/a.onnx', '--spec', 'x', '--report', 'x']), /outside/);
  console.log('bench-models self-test passed');
} else if (process.versions.electron) {
  electronMain(parse(process.argv.slice(2))).catch(error => { console.error(error); require('electron').app.exit(1); });
} else {
  try {
    const options = parse(process.argv.slice(2));
    for (const key of ['model', 'spec', 'images', 'report']) if (options[key]) options[key] = path.resolve(options[key]);
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    const args = [__filename, ...Object.entries(options).flatMap(([key, value]) => [`--${key}`, String(value)])];
    const child = require('node:child_process').spawn(require('electron'), args, { stdio: 'inherit', env });
    child.on('error', error => { console.error(error); process.exitCode = 1; });
    child.on('exit', code => { process.exitCode = code ?? 1; });
  } catch (error) { console.error(error.message); console.error('Usage: node scripts/bench-models.cjs --model <external.onnx> --spec <export.json> --report <external.json> [--images <provenance.json>] [--runs 5] [--threads 4]'); process.exitCode = 1; }
}
