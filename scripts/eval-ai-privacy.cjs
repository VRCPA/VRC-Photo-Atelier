/**
 * 手动评估工具：在 Electron 中对指定目录的所有图片运行隐私遮挡检测与分级，
 * 输出 benchmark 报告到 task/bench/ai-privacy-<YYYY-MM-DD>.md，
 * 并将遮挡后缩略图（长边 512）写入 tmp/ai-privacy-eval/（已 gitignore）。
 *
 * 用法：
 *   node scripts/eval-ai-privacy.cjs --dir "D:\样本\vrc" [--light|--strict] [--models-dir <path>]
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

if (!process.versions.electron) {
  const electronBin = require('electron');
  const res = spawnSync(electronBin, [__filename, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exit(res.status ?? 1);
}

const { app, BrowserWindow, protocol } = require('electron');
const { createModelStore } = require('../electron/optional-models.cjs');

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.onnx': 'application/octet-stream',
  '.json': 'application/json',
};

function parseArgs(argv) {
  let dir = null;
  let mode = 'standard';
  let modelsDir = null;
  let anonymize = false;
  let reportOut = null;
  let jsonOut = null;
  let thumbDir = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--strict') mode = 'strict';
    else if (a === '--light') mode = 'light';
    else if (a === '--anonymize') anonymize = true;
    else if (a === '--dir' && i + 1 < argv.length) dir = argv[++i];
    else if (a.startsWith('--dir=')) dir = a.slice('--dir='.length);
    else if (a === '--models-dir' && i + 1 < argv.length) modelsDir = argv[++i];
    else if (a.startsWith('--models-dir=')) modelsDir = a.slice('--models-dir='.length);
    else if (a === '--report-out' && i + 1 < argv.length) reportOut = argv[++i];
    else if (a.startsWith('--report-out=')) reportOut = a.slice('--report-out='.length);
    else if (a === '--json-out' && i + 1 < argv.length) jsonOut = argv[++i];
    else if (a.startsWith('--json-out=')) jsonOut = a.slice('--json-out='.length);
    else if (a === '--thumb-dir' && i + 1 < argv.length) thumbDir = argv[++i];
    else if (a.startsWith('--thumb-dir=')) thumbDir = a.slice('--thumb-dir='.length);
  }
  return { dir, mode, modelsDir, anonymize, reportOut, jsonOut, thumbDir };
}

function collectImages(rootDir) {
  const results = [];
  const walk = (cur) => {
    const entries = fs.readdirSync(cur, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile() && IMAGE_EXTS.has(path.extname(ent.name).toLowerCase())) {
        results.push({ full, rel: path.relative(rootDir, full).replace(/\\/g, '/') });
      }
    }
  };
  walk(rootDir);
  return results;
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function resolveModelFiles(defaultOptionalRoot, explicitModelsDir) {
  const needed = ['anime-censor-v1.0s.onnx', 'anime-rating-mnv3.onnx'];
  const map = new Map();

  // 1. 显式 --models-dir（支持直接目录或 optional-models 根目录）
  if (explicitModelsDir) {
    for (const name of needed) {
      const direct = path.join(explicitModelsDir, name);
      const nested = path.join(explicitModelsDir, 'aicheck', name);
      if (fs.existsSync(direct)) map.set(name, direct);
      else if (fs.existsSync(nested)) map.set(name, nested);
    }
    if (map.size === needed.length) return map;
  }

  // 2. 桌面版 userData/optional-models（校验通过的已安装模型）
  const store = createModelStore(defaultOptionalRoot);
  for (const name of needed) {
    const p = await store.resolve(name);
    if (p) map.set(name, p);
  }
  if (map.size === needed.length) return map;

  // 3. 兜底：仓库 public/models/
  const pubModels = path.resolve(__dirname, '..', 'public', 'models');
  map.clear();
  for (const name of needed) {
    const p = path.join(pubModels, name);
    if (fs.existsSync(p)) map.set(name, p);
  }
  if (map.size === needed.length) return map;

  return null;
}

const args = parseArgs(process.argv.slice(2));
if (!args.dir) {
  console.error('Usage: node scripts/eval-ai-privacy.cjs --dir <image-dir> [--light|--strict] [--models-dir <dir>]');
  app.exit(2);
}

const imageDir = path.resolve(args.dir);
if (!fs.existsSync(imageDir) || !fs.statSync(imageDir).isDirectory()) {
  console.error(`Directory not found: ${imageDir}`);
  app.exit(2);
}

const defaultOptionalRoot = path.join(app.getPath('userData'), 'optional-models');
const isolatedUserData = path.join(os.tmpdir(), 'vrcpa-eval-ai-privacy-' + process.pid);
app.setPath('userData', isolatedUserData);

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

app.whenReady().then(async () => {
  const timeout = setTimeout(() => {
    console.error('eval-ai-privacy timed out');
    app.exit(1);
  }, 15 * 60 * 1000);

  let server;
  let win;
  let exitCode = 1;
  try {
    const modelFiles = await resolveModelFiles(defaultOptionalRoot, args.modelsDir);
    if (!modelFiles) {
      throw new Error(
        `aicheck models not found. Download them in Settings -> Extra features (looked in ${defaultOptionalRoot} and public/models), or pass --models-dir.`,
      );
    }

    const images = collectImages(imageDir);
    if (!images.length) {
      throw new Error(`No jpg/png/webp images found in ${imageDir}`);
    }

    const repoRoot = path.resolve(__dirname, '..');
    const thumbDir = args.thumbDir ? path.resolve(args.thumbDir) : path.join(repoRoot, 'tmp', 'ai-privacy-eval');
    await fsp.mkdir(thumbDir, { recursive: true });

    protocol.handle('app', async (request) => {
      const rel = decodeURIComponent(new URL(request.url).pathname);
      if (rel.startsWith('/models/')) {
        const name = rel.slice('/models/'.length);
        const file = modelFiles.get(name);
        if (file) {
          const data = await fsp.readFile(file);
          return new Response(data, {
            headers: {
              'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
              'Access-Control-Allow-Origin': '*',
              'Cross-Origin-Resource-Policy': 'cross-origin',
            },
          });
        }
      }
      return new Response('Not Found', { status: 404 });
    });

    const evalPlugin = {
      name: 'ai-privacy-eval-server',
      configureServer(srv) {
        srv.middlewares.use(async (req, res, next) => {
          res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
          res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');

          if (req.url === '/__eval/list' && req.method === 'GET') {
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                mode: args.mode,
                files: images.map((im, index) => ({ index, name: im.rel })),
              }),
            );
            return;
          }

          if (req.url && req.url.startsWith('/__eval/img/') && req.method === 'GET') {
            const idx = Number(req.url.slice('/__eval/img/'.length));
            const item = images[idx];
            if (!item) {
              res.statusCode = 404;
              res.end('Not found');
              return;
            }
            const ext = path.extname(item.full).toLowerCase();
            res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
            fs.createReadStream(item.full).pipe(res);
            return;
          }

          if (req.url && req.url.startsWith('/__eval/thumb/') && req.method === 'POST') {
            const idx = Number(req.url.slice('/__eval/thumb/'.length));
            const item = images[idx];
            if (!item) {
              res.statusCode = 404;
              res.end('Not found');
              return;
            }
            const chunks = [];
            for await (const c of req) chunks.push(c);
            const safeName = args.anonymize
              ? `sample-${String(idx + 1).padStart(3, '0')}.png`
              : item.rel.replace(/[\\/]/g, '__').replace(/\.[^.]+$/, '') + '.png';
            await fsp.writeFile(path.join(thumbDir, safeName), Buffer.concat(chunks));
            res.statusCode = 200;
            res.end('ok');
            return;
          }

          next();
        });
      },
    };

    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({
      root: repoRoot,
      plugins: [evalPlugin],
      server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/tmp/**', '**/task/**'] } },
      logLevel: 'error',
    });
    await server.listen();

    win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
    win.webContents.on('console-message', (ev) => {
      if (ev.level >= 2) console.error('[renderer]', ev.message);
    });
    await win.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/scripts/eval-ai-privacy.html`);

    let output;
    while (!output || output === 'Running…') {
      output = await win.webContents.executeJavaScript('document.querySelector("#result")?.textContent');
      if (!output || output === 'Running…') await new Promise((r) => setTimeout(r, 150));
    }

    const result = JSON.parse(output);
    if (result.error) throw new Error(result.error);

    const rows = result.rows;
    const detectTimes = rows.map((r) => r.detectMs);
    const ratingTimes = rows.map((r) => (r.boxCount > 0 ? r.ratingAfterMs : r.ratingBeforeMs));
    const withheldCount = rows.filter((r) => r.withheld).length;
    const withheldPct = ((withheldCount / rows.length) * 100).toFixed(1);

    const mode = result.mode;
    const lines = [
      `# AI Privacy Eval (${todayStr()})`,
      '',
      `- 模式：\`${mode}\`（detect=${result.params.detect}, r18=${result.params.r18}, pad=${result.params.pad}, padMin=${result.params.padMin}）`,
      args.anonymize ? `- 样本数：共 ${rows.length} 张（已匿名化）` : `- 样本目录：\`${imageDir}\`（共 ${rows.length} 张）`,
      `- 缩略图目录：\`${path.relative(repoRoot, thumbDir).replace(/\\/g, '/')}/\`（长边 512，已 gitignore）`,
      '',
      '## 汇总',
      '',
      `- 检测耗时：P50 = **${percentile(detectTimes, 50).toFixed(1)} ms** · P95 = **${percentile(detectTimes, 95).toFixed(1)} ms**`,
      `- 分级耗时：P50 = **${percentile(ratingTimes, 50).toFixed(1)} ms** · P95 = **${percentile(ratingTimes, 95).toFixed(1)} ms**`,
      `- 被扣图比例：**${withheldCount} / ${rows.length} (${withheldPct}%)**`,
      '',
      '## 逐张结果',
      '',
      args.anonymize
        ? '| 样本 | 框数 | 最高分 | 遮挡前 r18 | 遮挡后 r18 | 扣图 | 检测耗时 (ms) | 分级前 (ms) | 分级后 (ms) |'
        : '| 文件 | 尺寸 | 框数 | 最高分 | 遮挡前 r18 | 遮挡后 r18 | 扣图 | 检测耗时 (ms) | 分级前 (ms) | 分级后 (ms) |',
      args.anonymize
        ? '|---|---:|---:|---:|---:|:---:|---:|---:|---:|'
        : '|---|---:|---:|---:|---:|---:|:---:|---:|---:|---:|',
      ...rows.map((r, i) =>
        args.anonymize
          ? `| sample-${String(i + 1).padStart(3, '0')} | ${r.boxCount} | ${r.maxScore.toFixed(3)} | ${r.r18Before.toFixed(4)} | ${r.r18After.toFixed(4)} | ${r.withheld ? '是' : '否'} | ${r.detectMs.toFixed(1)} | ${r.ratingBeforeMs.toFixed(1)} | ${r.ratingAfterMs.toFixed(1)} |`
          : `| ${r.name} | ${r.width}×${r.height} | ${r.boxCount} | ${r.maxScore.toFixed(3)} | ${r.r18Before.toFixed(4)} | ${r.r18After.toFixed(4)} | ${r.withheld ? '是' : '否'} | ${r.detectMs.toFixed(1)} | ${r.ratingBeforeMs.toFixed(1)} | ${r.ratingAfterMs.toFixed(1)} |`,
      ),
      '',
    ];

    const benchDir = path.join(repoRoot, 'task', 'bench');
    const reportPath = args.reportOut ? path.resolve(args.reportOut) : path.join(benchDir, `ai-privacy-${todayStr()}.md`);
    await fsp.mkdir(path.dirname(reportPath), { recursive: true });
    await fsp.writeFile(reportPath, lines.join('\n'), 'utf8');
    if (args.jsonOut) {
      const jsonPath = path.resolve(args.jsonOut);
      await fsp.mkdir(path.dirname(jsonPath), { recursive: true });
      const safeRows = rows.map((r, i) => ({
        id: `sample-${String(i + 1).padStart(3, '0')}`,
        group: r.name.includes('/') ? r.name.split('/')[0] : 'root',
        boxCount: r.boxCount,
        maxScore: r.maxScore,
        r18Before: r.r18Before,
        r18After: r.r18After,
        withheld: r.withheld,
        detectMs: r.detectMs,
        ratingBeforeMs: r.ratingBeforeMs,
        ratingAfterMs: r.ratingAfterMs,
      }));
      await fsp.writeFile(jsonPath, JSON.stringify({ mode, params: result.params, rows: safeRows }, null, 2), 'utf8');
    }

    console.log(
      JSON.stringify(
        {
          report: path.relative(repoRoot, reportPath),
          thumbs: path.relative(repoRoot, thumbDir),
          mode,
          count: rows.length,
          withheld: `${withheldCount}/${rows.length} (${withheldPct}%)`,
          detectP50Ms: Number(percentile(detectTimes, 50).toFixed(1)),
          detectP95Ms: Number(percentile(detectTimes, 95).toFixed(1)),
          ratingP50Ms: Number(percentile(ratingTimes, 50).toFixed(1)),
          ratingP95Ms: Number(percentile(ratingTimes, 95).toFixed(1)),
          maxR18After: Number(Math.max(...rows.map((r) => r.r18After)).toFixed(4)),
        },
        null,
        2,
      ),
    );
    exitCode = 0;
  } catch (err) {
    console.error(err);
  } finally {
    clearTimeout(timeout);
    win?.destroy();
    await server?.close();
    await fsp.rm(isolatedUserData, { recursive: true, force: true }).catch(() => {});
    app.exit(exitCode);
  }
});
