const assert = require('node:assert/strict');
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
app.setPath('userData', path.join(require('node:os').tmpdir(), `vrcpa-output-${process.pid}`));
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  let server, win;
  const timeout=setTimeout(()=>app.exit(1),60000);
  try {
    const { createServer } = await require('./import-vite.cjs')();
    server=await createServer({server:{host:'127.0.0.1',port:0,watch:{ignored:['**/tmp/**','**/native/**','**/build/**']}}}); await server.listen();
    win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
    await win.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/scripts/test-livecam-output.html`);
    let output;
    do { await new Promise(r=>setTimeout(r,50)); output=await win.webContents.executeJavaScript('document.querySelector("#result").textContent'); } while(output==='Running…');
    const result=JSON.parse(output); assert.ok(!result.error,result.error);
    assert.equal(result.samples.length, 6);
    for(const s of result.samples) {
      assert.equal(s.size,s.width*s.height*4);
      const intensity = s.bypass ? [240, 256] : [80, 200];
      assert.ok(s.top[0]>intensity[0] && s.top[0]<intensity[1] && s.top[2]<15,JSON.stringify(s));
      assert.ok(s.bottom[2]>intensity[0] && s.bottom[2]<intensity[1] && s.bottom[0]<15,JSON.stringify(s));
      assert.deepEqual(s.black,[0,0,0,255]);
    }
    console.log('Live output GPU orientation, contain, grading/bypass, 720p/1080p rebuild, two-slot backpressure and failure cleanup passed');
    win.destroy(); await server.close(); clearTimeout(timeout); app.exit(0);
  } catch(e) { console.error(e); win?.destroy(); await server?.close(); clearTimeout(timeout); app.exit(1); }
});
