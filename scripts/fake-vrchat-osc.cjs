#!/usr/bin/env node
/**
 * VRChat OSC + OSCQuery 本地模拟器（开发与测试用）
 *
 * 用法：
 *   node scripts/fake-vrchat-osc.cjs [--no-vl2] [--no-rig] [--no-camera-values] [--camera-closed] [--osc-port 9000] [--http-port 9123] [--album <dir>]
 *
 * 配合环境变量启动 VRCPA：
 *   VRCPA_LIVECAM_OSC=127.0.0.1:9000
 *   VRCPA_LIVECAM_OSCQUERY=http://127.0.0.1:9123
 *
 * 交互按键（TTY 终端）：
 *   a  模拟换模型（切换 avatarId，参数归零）
 *   c  切换模拟游戏相机开/关（Mode=1, Zoom=45 <-> Mode=0, Zoom="NaN"）
 *   q / Ctrl+C  退出
 */
'use strict';

const dgram = require('node:dgram');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { crc32, deflateSync } = require('node:zlib');
const { decodeMessage } = require('../electron/livecam/osc-codec.cjs');

// ---- 模拟相册写图（--album） ----
const PHOTO_WIDTH = 1920;
const PHOTO_HEIGHT = 1080;
let demoPng;

function pngChunk(type, data) {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 'ascii');
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

function makePhoto() {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(PHOTO_WIDTH, 0);
  header.writeUInt32BE(PHOTO_HEIGHT, 4);
  header[8] = 8;
  header[9] = 2;
  const stride = PHOTO_WIDTH * 3 + 1;
  const pixels = Buffer.alloc(stride * PHOTO_HEIGHT);
  for (let y = 0; y < PHOTO_HEIGHT; y++) {
    for (let x = 0; x < PHOTO_WIDTH; x++) {
      const i = y * stride + 1 + x * 3;
      pixels[i] = (255 * x) / (PHOTO_WIDTH - 1);
      pixels[i + 1] = (255 * y) / (PHOTO_HEIGHT - 1);
      pixels[i + 2] = 160;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function savePhoto(album, date) {
  const pad = (value, n = 2) => String(value).padStart(n, '0');
  const month = `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
  const time = `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
  const folder = path.join(album, month);
  const file = path.join(folder, `VRChat_${month}-${pad(date.getDate())}_${time}_${PHOTO_WIDTH}x${PHOTO_HEIGHT}.png`);
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(file + '.tmp', demoPng ??= makePhoto());
  await fs.rename(file + '.tmp', file);
}

function parseArgs(argv) {
  const opts = {
    noVrcPlus: false,
    noVl2: false,
    noRig: false,
    noCameraValues: false,
    cameraClosed: false,
    oscPort: 9000,
    httpPort: 9123,
    album: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-vrc-plus') { opts.noVrcPlus = true; continue; }
    if (a === '--no-vl2') opts.noVl2 = true;
    else if (a === '--no-rig') opts.noRig = true;
    else if (a === '--no-camera-values') opts.noCameraValues = true;
    else if (a === '--camera-closed') opts.cameraClosed = true;
    else if (a === '--osc-port' && argv[i + 1]) opts.oscPort = Number(argv[++i]);
    else if (a === '--http-port' && argv[i + 1]) opts.httpPort = Number(argv[++i]);
    else if (a === '--album' && argv[i + 1]) opts.album = argv[++i];
  }
  return opts;
}

function nowStamp() {
  const d = new Date();
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function makeNode(fullPath, type, value, includeValue = true) {
  const node = { FULL_PATH: fullPath, TYPE: type, ACCESS: 3 };
  if (includeValue && value !== undefined) node.VALUE = [value];
  return node;
}

/** VL2 2.12 对焦 / 遮罩 / 输出参数：[名称, OSC 类型, 初始值]；opts.vl2Extras === false 时模拟旧版 VL2 */
const VL2_EXTRAS = [
  ['VirtualLens2_AFMode', 'i', 0],
  ['VirtualLens2_AFSpeed', 'i', 1],
  ['VirtualLens2_TrackingSpeed', 'i', 2],
  ['VirtualLens2_FocusLock', 'T', false],
  ['VirtualLens2_Distance', 'f', 0],
  ['VirtualLens2_TouchOverride', 'T', false],
  ['VirtualLens2_TouchOverrideX', 'f', 0],
  ['VirtualLens2_TouchOverrideY', 'f', 0],
  ['VirtualLens2_LocalPlayerMask', 'T', true],
  ['VirtualLens2_RemotePlayerMask', 'T', true],
  ['VirtualLens2_UIMask', 'T', false],
  ['VirtualLens2_ItemMask', 'T', true],
  ['VirtualLens2_Resolution', 'i', 2],
  ['VirtualLens2_FarPlane', 'i', 0],
  ['VirtualLens2_DepthEnabler', 'T', true],
  ['VirtualLens2_DepthCleaner', 'i', 2],
  ['VirtualLens2_Version', 'i', 21204],
  ['VirtualLens2_Resolution_X', 'i', 3840],
  ['VirtualLens2_Resolution_Y', 'i', 2160],
];

function createFakeState(opts) {
  let avatarIndex = 1;
  const values = new Map();

  function resetAvatarParams() {
    values.set('/avatar/change', `avtr_fake_00000000-0000-0000-0000-${String(avatarIndex).padStart(12, '0')}`);
    if (!opts.noVl2) {
      values.set('/avatar/parameters/VirtualLens2_Enable', 0);
      values.set('/avatar/parameters/VirtualLens2_ExternalPose', 0);
      values.set('/avatar/parameters/VirtualLens2_Zoom', 0.35);
      values.set('/avatar/parameters/VirtualLens2_Aperture', 0.5);
      values.set('/avatar/parameters/VirtualLens2_Exposure', 0.5);
      // VL2 只读量程参数名
      values.set('/avatar/parameters/VirtualLens2_Zoom_Min', 12);
      values.set('/avatar/parameters/VirtualLens2_Zoom_Max', 300);
      values.set('/avatar/parameters/VirtualLens2_Aperture_Min', 1);
      values.set('/avatar/parameters/VirtualLens2_Aperture_Max', 22);
      values.set('/avatar/parameters/VirtualLens2_Exposure_Range', 3);
      for (const [name, , value] of VL2_EXTRAS) values.set(`/avatar/parameters/${name}`, value);
    }
    if (!opts.noRig) {
      values.set('/avatar/parameters/VRCPA_CamX', 0);
      values.set('/avatar/parameters/VRCPA_CamY', 0);
      values.set('/avatar/parameters/VRCPA_CamZ', 0);
      values.set('/avatar/parameters/VRCPA_CamYaw', 0);
      values.set('/avatar/parameters/VRCPA_CamPitch', 0);
      values.set('/avatar/parameters/VRCPA_CamRoll', 0);
      values.set('/avatar/parameters/VRCPA_AnchorWorldLock', 0);
    }
  }

  values.set('/usercamera/Mode', opts.cameraClosed ? 0 : 1);
  values.set('/usercamera/Streaming', false);
  values.set('/usercamera/Capture', false);
  values.set('/usercamera/Zoom', opts.cameraClosed ? 'NaN' : 45);
  resetAvatarParams();

  function buildTree() {
    const paramContents = {};
    if (!opts.noVl2) {
      paramContents.VirtualLens2_Enable = makeNode('/avatar/parameters/VirtualLens2_Enable', 'i', values.get('/avatar/parameters/VirtualLens2_Enable'));
      paramContents.VirtualLens2_ExternalPose = makeNode('/avatar/parameters/VirtualLens2_ExternalPose', 'i', values.get('/avatar/parameters/VirtualLens2_ExternalPose'));
      paramContents.VirtualLens2_Zoom = makeNode('/avatar/parameters/VirtualLens2_Zoom', 'f', values.get('/avatar/parameters/VirtualLens2_Zoom'));
      paramContents.VirtualLens2_Aperture = makeNode('/avatar/parameters/VirtualLens2_Aperture', 'f', values.get('/avatar/parameters/VirtualLens2_Aperture'));
      paramContents.VirtualLens2_Exposure = makeNode('/avatar/parameters/VirtualLens2_Exposure', 'f', values.get('/avatar/parameters/VirtualLens2_Exposure'));
      paramContents.VirtualLens2_Zoom_Min = makeNode('/avatar/parameters/VirtualLens2_Zoom_Min', 'f', values.get('/avatar/parameters/VirtualLens2_Zoom_Min'));
      paramContents.VirtualLens2_Zoom_Max = makeNode('/avatar/parameters/VirtualLens2_Zoom_Max', 'f', values.get('/avatar/parameters/VirtualLens2_Zoom_Max'));
      paramContents.VirtualLens2_Aperture_Min = makeNode('/avatar/parameters/VirtualLens2_Aperture_Min', 'f', values.get('/avatar/parameters/VirtualLens2_Aperture_Min'));
      paramContents.VirtualLens2_Aperture_Max = makeNode('/avatar/parameters/VirtualLens2_Aperture_Max', 'f', values.get('/avatar/parameters/VirtualLens2_Aperture_Max'));
      paramContents.VirtualLens2_Exposure_Range = makeNode('/avatar/parameters/VirtualLens2_Exposure_Range', 'f', values.get('/avatar/parameters/VirtualLens2_Exposure_Range'));
      if (opts.vl2Extras !== false) {
        for (const [name, type] of VL2_EXTRAS) {
          const address = `/avatar/parameters/${name}`;
          const value = values.get(address);
          paramContents[name] = makeNode(address, type === 'T' ? (value ? 'T' : 'F') : type, value);
        }
      }
    }
    if (!opts.noRig) {
      for (const k of ['VRCPA_CamX', 'VRCPA_CamY', 'VRCPA_CamZ', 'VRCPA_CamYaw', 'VRCPA_CamPitch']) {
        const p = `/avatar/parameters/${k}`;
        paramContents[k] = makeNode(p, 'f', values.get(p));
      }
      if (opts.roll) {
        const address = '/avatar/parameters/VRCPA_CamRoll';
        paramContents.VRCPA_CamRoll = makeNode(address, 'f', values.get(address));
      }
      if (opts.worldLock) {
        const address = '/avatar/parameters/VRCPA_AnchorWorldLock';
        paramContents.VRCPA_AnchorWorldLock = makeNode(address, 'f', values.get(address));
      }
    }

    const incCam = !opts.noCameraValues;
    return {
      FULL_PATH: '/',
      CONTENTS: {
        avatar: {
          FULL_PATH: '/avatar',
          CONTENTS: {
            change: makeNode('/avatar/change', 's', values.get('/avatar/change')),
            parameters: {
              FULL_PATH: '/avatar/parameters',
              CONTENTS: paramContents,
            },
          },
        },
        usercamera: {
          FULL_PATH: '/usercamera',
          CONTENTS: {
            Mode: makeNode('/usercamera/Mode', 'i', values.get('/usercamera/Mode'), incCam),
            Streaming: makeNode('/usercamera/Streaming', 'T', values.get('/usercamera/Streaming'), incCam),
            Capture: makeNode('/usercamera/Capture', 'T', values.get('/usercamera/Capture'), incCam),
            Zoom: makeNode('/usercamera/Zoom', 'f', values.get('/usercamera/Zoom'), incCam),
          },
        },
      },
    };
  }

  function lookupNode(tree, reqPath) {
    const clean = reqPath.replace(/\?.*$/, '').replace(/\/+$/, '') || '/';
    if (clean === '/') return tree;
    const segments = clean.split('/').filter(Boolean);
    let cur = tree;
    for (const seg of segments) {
      if (!cur || !cur.CONTENTS || !(seg in cur.CONTENTS)) return null;
      cur = cur.CONTENTS[seg];
    }
    return cur;
  }

  function switchAvatar() {
    avatarIndex += 1;
    resetAvatarParams();
    console.log(`${nowStamp()} [avatar-change] ${values.get('/avatar/change')}`);
  }

  function toggleCameraOpen() {
    const isOpen = values.get('/usercamera/Zoom') !== 'NaN' && values.get('/usercamera/Mode') > 0;
    if (isOpen) {
      values.set('/usercamera/Mode', 0);
      values.set('/usercamera/Zoom', 'NaN');
      console.log(`${nowStamp()} [camera-toggle] closed (Mode=0, Zoom=NaN)`);
    } else {
      values.set('/usercamera/Mode', 1);
      values.set('/usercamera/Zoom', 45);
      console.log(`${nowStamp()} [camera-toggle] opened (Mode=1, Zoom=45)`);
    }
  }

  return { values, buildTree, lookupNode, switchAvatar, toggleCameraOpen };
}

function startFakeServer(opts = {}) {
  const state = createFakeState(opts);
  const udp = dgram.createSocket('udp4');
  const shutters = new Set();

  udp.on('message', (buf) => {
    let msg;
    try {
      msg = decodeMessage(buf);
    } catch (err) {
      console.error(`${nowStamp()} [decode-error] ${err.message}`);
      return;
    }
    const types = msg.args.map((a) => a.type).join('');
    const vals = msg.args.map((a) => a.value);
    if (vals.length > 0 && !(opts.noVrcPlus && msg.address === '/usercamera/Mode' && vals[0] === 5)) {
      state.values.set(msg.address, vals[0]);
      if (msg.address === '/usercamera/Mode' && vals[0] === 0) {
        state.values.set('/usercamera/Zoom', 'NaN');
      }
    }
    if (opts.onMessage) opts.onMessage(msg.address, vals);
    else console.log(`${nowStamp()} ${msg.address} ,${types} ${vals.map((v) => JSON.stringify(v)).join(' ')}`);

    // ---- 模拟相册写图（--album） ----
    if (opts.album && msg.address === '/usercamera/Capture' && vals[0] === true) {
      const captured = new Date();
      const shutter = setTimeout(() => {
        shutters.delete(shutter);
        void savePhoto(opts.album, captured).catch((error) => console.error('[album]', error.message));
      }, 800);
      shutters.add(shutter);
    }
  });

  const server = http.createServer((req, res) => {
    const tree = state.buildTree();
    const node = state.lookupNode(tree, req.url || '/');
    if (!node) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(node));
  });

  return new Promise((resolve, reject) => {
    udp.once('error', reject);
    server.once('error', reject);
    udp.bind(opts.oscPort ?? 9000, '127.0.0.1', () => {
      server.listen(opts.httpPort ?? 9123, '127.0.0.1', () => {
        const oscPort = udp.address().port;
        const httpPort = server.address().port;
        resolve({
          oscPort,
          httpPort,
          state,
          close: () =>
            new Promise((done) => {
              for (const timer of shutters) clearTimeout(timer);
              shutters.clear();
              try { udp.close(); } catch { /* ignore */ }
              server.close(() => done());
            }),
        });
      });
    });
  });
}

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  startFakeServer(opts).then((srv) => {
    console.log(`Fake VRChat OSC listening on udp://127.0.0.1:${srv.oscPort}, OSCQuery on http://127.0.0.1:${srv.httpPort}`);
    console.log(`Flags: noVl2=${opts.noVl2} noRig=${opts.noRig} noCameraValues=${opts.noCameraValues}`);
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (key) => {
        if (key === '\u0003' || key === 'q') {
          void srv.close().then(() => process.exit(0));
        } else if (key === 'a') {
          srv.state.switchAvatar();
        } else if (key === 'c') {
          srv.state.toggleCameraOpen();
        }
      });
    }
    process.on('SIGINT', () => void srv.close().then(() => process.exit(0)));
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { startFakeServer };
