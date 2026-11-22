const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { app, BrowserWindow } = require('electron');

app.setPath('userData', join(tmpdir(), 'vrcpa-compare-timelapse-test-' + process.pid));

app.whenReady().then(async () => {
  const timeout = setTimeout(() => { console.error('Compare/timelapse desktop test timed out'); app.exit(1); }, 120_000);
  let server, win;
  let exitCode = 1;
  try {
    const { createServer } = await require('./import-vite.cjs')();
    server = await createServer({
      server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/tmp/**', '**/task/**'] } },
    });
    await server.listen();
    win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
    await win.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/scripts/test-compare-timelapse-desktop.html`);
    let output;
    while (!output || output === 'Running…') {
      output = await win.webContents.executeJavaScript('document.querySelector("#result")?.textContent');
      if (!output || output === 'Running…') await new Promise((resolve) => setTimeout(resolve, 120));
    }
    const result = JSON.parse(output);
    assert.ok(result.ok, result.error || 'Unknown failure');

    // 1. 纯净左侧原图断言（即便开了镜头畸变、色差、抗锯齿、去色带、左侧马赛克）
    assert.equal(result.leftMaxDiff, 0, `Left side must be pure original (maxDiff=${result.leftMaxDiff}, mae=${result.leftMae})`);
    assert.ok(result.rightDiffFromRaw > 15, `Right side must show edits (diff=${result.rightDiffFromRaw})`);
    assert.ok(result.rightVsAfterMae < 1.5, `Right side must match full render (mae=${result.rightVsAfterMae})`);

    // 2. 对比图导出尺寸与 3 种角标材质样式
    assert.equal(result.compareW, 960);
    assert.equal(result.compareH, 540);
    for (const st of ['glass', 'frosted-dark', 'frosted-light']) {
      assert.ok(result.compareStylesPng?.[st]?.startsWith('data:image/png;base64,'), `Missing compare PNG for ${st}`);
      assert.ok(result.badgeStylesPng?.[st]?.startsWith('data:image/png;base64,'), `Missing badge PNG for ${st}`);
    }
    assert.notEqual(result.badgeStylesPng['glass'], result.badgeStylesPng['frosted-dark'], 'frosted-dark should differ from glass');
    assert.notEqual(result.badgeStylesPng['frosted-dark'], result.badgeStylesPng['frosted-light'], 'frosted-light should differ from frosted-dark');

    // 3. MP4 / WebM 视频编码断言
    assert.ok(result.videoBytes > 10_000, `Encoded video too small: ${result.videoBytes}`);
    assert.ok(result.progressTicks >= result.videoFrames, `Expected progress updates (${result.progressTicks}/${result.videoFrames})`);
    if (result.videoExt === 'mp4') {
      assert.ok(result.hasFtyp && result.hasMoov && result.hasMdat, 'MP4 must contain ftyp, moov and mdat boxes');
    }

    // 若通过环境变量指定输出目录，则把两张样图落盘供目检
    const dumpDir = process.env.VRCPA_DUMP_SAMPLES;
    if (dumpDir) {
      fs.mkdirSync(dumpDir, { recursive: true });
      const writePng = (name, url) => {
        const b64 = String(url || '').replace(/^data:image\/png;base64,/, '');
        if (b64) fs.writeFileSync(join(dumpDir, name), Buffer.from(b64, 'base64'));
      };
      writePng('compare-sample.png', result.comparePng);
      writePng('compare-frosted-dark.png', result.compareStylesPng['frosted-dark']);
      writePng('compare-frosted-light.png', result.compareStylesPng['frosted-light']);
      writePng('timelapse-badge-sample.png', result.badgePng);
      writePng('timelapse-badge-frosted-dark.png', result.badgeStylesPng['frosted-dark']);
      writePng('timelapse-badge-frosted-light.png', result.badgeStylesPng['frosted-light']);
    }

    console.log(JSON.stringify({
      leftMaxDiff: result.leftMaxDiff,
      rightDiffFromRaw: Number(result.rightDiffFromRaw.toFixed(2)),
      rightVsAfterMae: Number(result.rightVsAfterMae.toFixed(3)),
      videoExt: result.videoExt,
      videoSizeKB: Math.round(result.videoBytes / 1024),
      videoDims: `${result.videoW}x${result.videoH}`,
      videoFrames: result.videoFrames,
      mp4Boxes: result.videoExt === 'mp4' ? { ftyp: result.hasFtyp, moov: result.hasMoov, mdat: result.hasMdat } : null,
    }));
    exitCode = 0;
  } catch (error) {
    console.error(error);
  } finally {
    clearTimeout(timeout);
    win?.destroy();
    await server?.close();
    app.exit(exitCode);
  }
});
