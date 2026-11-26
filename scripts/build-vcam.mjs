import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('build:vcam requires Windows x64 with MSVC and Windows SDK');
const out = path.join(root, 'build/vcam');
const cache = path.join(root, 'tmp/vcam-build');
fs.mkdirSync(cache, { recursive: true });
fs.mkdirSync(out, { recursive: true });
const run = (exe, args) => execFileSync(exe, args, { cwd: root, stdio: 'inherit', windowsHide: true });
if (!process.argv.includes('--smoke')) {
  const vswhere = path.join(process.env['ProgramFiles(x86)'], 'Microsoft Visual Studio/Installer/vswhere.exe');
  const vs = execFileSync(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], { encoding: 'utf8' }).trim();
  if (!vs) throw new Error('Install Visual Studio Desktop development with C++ and Windows SDK');
  const bundled = path.join(vs, 'Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe');
  const cmake = fs.existsSync(bundled) ? bundled : 'cmake';
  // Node-API v8 uses stable C symbols only; no Electron/V8 headers.
  const version = '22.16.0';
  const include = path.join(cache, 'include'); fs.mkdirSync(include, { recursive: true });
  for (const name of ['node_api.h', 'node_api_types.h', 'js_native_api.h', 'js_native_api_types.h', 'node.lib']) {
    const dest = name === 'node.lib' ? path.join(cache, name) : path.join(include, name);
    if (!fs.existsSync(dest)) {
      const url = name === 'node.lib' ? `https://nodejs.org/dist/v${version}/win-x64/node.lib` : `https://raw.githubusercontent.com/nodejs/node/v${version}/src/${name}`;
      const response = await fetch(url); if (!response.ok) throw new Error(`Download failed: ${url}`);
      fs.writeFileSync(dest, Buffer.from(await response.arrayBuffer()));
    }
  }
  run(cmake, ['-S', 'native/vcam', '-B', path.join(cache, 'cmake'), '-A', 'x64', `-DNODE_INCLUDE=${include}`, `-DNODE_LIB=${path.join(cache, 'node.lib')}`, `-DOUTPUT_DIR=${out}`]);
  run(cmake, ['--build', path.join(cache, 'cmake'), '--config', 'Release', '--parallel']);
  const versions = fs.readdirSync(path.join(vs, 'VC/Tools/MSVC')).sort();
  const dumpbin = path.join(vs, 'VC/Tools/MSVC', versions.at(-1), 'bin/Hostx64/x64/dumpbin.exe');
  for (const file of ['vrcpa-vcam.dll', 'vrcpa-vcam-bridge.node']) {
    const imports = execFileSync(dumpbin, ['/dependents', path.join(out, file)], { encoding: 'utf8' });
    assert.doesNotMatch(imports, /VCRUNTIME\d|MSVCP\d|MSVCR\d/i, 'Static CRT required');
  }
}
const bridge = createRequire(import.meta.url)(path.join(out, 'vrcpa-vcam-bridge.node'));
bridge.init(path.join(out, 'vrcpa-vcam.dll'));
bridge.init(path.join(out, 'vrcpa-vcam.dll'));
for (const [w, h, fps] of [[320,180,30],[1280,720,30],[1920,1080,30],[1920,1080,60]]) {
  assert.equal(bridge.start(w,h,fps), true);
  assert.equal(typeof bridge.isConnected(), 'boolean');
  const rgba = Buffer.alloc(w*h*4);
  for(let i=0;i<rgba.length;i+=4) { rgba[i]=255; rgba[i+3]=255; }
  for(let i=w*(h-1)*4;i<rgba.length;i+=4) { rgba[i]=0; rgba[i+2]=255; }
  assert.equal(bridge.sendRgbaFrame(rgba,w,h),true);
  run(path.join(cache, 'cmake/vcam-inspect.exe'), []);
  assert.throws(() => bridge.sendRgbaFrame(rgba.subarray(4),w,h));
  assert.throws(() => bridge.sendRgbaFrame(rgba,w+2,h));
}
assert.throws(() => bridge.start(65,180,30));
bridge.stop(); bridge.stop();
assert.equal(bridge.isConnected(),false);
assert.equal(bridge.start(320,180,30),true); bridge.stop();
console.log('Virtual camera native smoke passed (unregistered sender).');

const electron = createRequire(import.meta.url)('electron');
const electronEnv = { ...process.env }; delete electronEnv.ELECTRON_RUN_AS_NODE;
execFileSync(electron, [path.join(root, 'scripts/test-vcam-native.cjs')], { cwd: root, env: electronEnv, stdio: 'inherit', windowsHide: true, timeout: 30000 });
