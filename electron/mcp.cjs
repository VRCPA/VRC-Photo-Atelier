/**
 * MCP（Model Context Protocol）服务：让第三方 AI 客户端操作 VRC Photo Atelier。
 *
 *  - 传输：Streamable HTTP（POST + JSON 响应，无状态），只监听 127.0.0.1
 *  - 认证：每个请求都必须带 `Authorization: Bearer <token>`；拒绝带浏览器 Origin 的请求（防 DNS 重绑定）
 *  - 工具调用转交给页面执行（页面持有照片、参数与 WebGL 引擎），结果原样返回
 *
 * 通过 JSON-RPC 实现 initialize / ping / tools/list / tools/call。
 */
const http = require('node:http');
const crypto = require('node:crypto');
const BRAND = require('./brand.json');

const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
// Up to 3 MiB image bytes as base64, plus bounded JSON/tool metadata.
const MAX_BODY = 4 * 1024 * 1024 + 16 * 1024;
const CALL_TIMEOUT = 180 * 1000;

const num = (description, min, max) => ({ type: 'number', minimum: min, maximum: max, description });
const LOCAL_ADJ_SCHEMA = {
  type: 'object',
  description:
    'Local adjustments applied inside the mask. exposure -4..4 (EV); contrast, highlights, shadows, whites, blacks, temp, tint, hue, saturation, vibrance, texture, clarity, dehaze, sharpness, noise -100..100; noiseColor, skinSmooth, skinUnify, skinWhiten, blur, blurFeather, glowSoft, glowBloom, grain, rimAmount, rimWidth, rimFeather, rimSat 0..100; skinRuddy -50..50; rimAngle, rimHue, colorHue 0..360; colorSat 0..100 tints the area (colorSat 0 = no tint).',
  additionalProperties: { type: 'number' },
};

const TOOLS = [
  ...require('./mcp-comic-tools.cjs'),
  ...require('./mcp-livecam-tools.cjs'),
  {
    name: 'get_editor_state',
    title: 'Get editor state',
    description:
      'Returns the current photo, its non-default adjustments, masks, history position and whether there are unsaved changes. Call this first. Also returns optional-model capabilities: unavailable features require the user to review terms and download in Settings > Extra features. Never accept terms or download models for the user. current_photo.lut is {name, size, available} when a LUT is applied (available is false if that LUT is not loaded), otherwise null.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'list_photos',
    title: 'List photos',
    description: 'Lists photos in the open workspace with rating, flag, tags and VRChat world name.',
    inputSchema: {
      type: 'object',
      properties: {
        offset: { type: 'integer', minimum: 0, default: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'select_photo',
    title: 'Open a photo',
    description: 'Opens a photo in the Develop module. Waits until it is loaded and ready to edit.',
    inputSchema: {
      type: 'object',
      properties: { photo_id: { type: 'string', description: 'photo_id from list_photos' } },
      required: ['photo_id'],
    },
  },
  {
    name: 'get_preview',
    title: 'Render preview',
    description:
      'Renders a JPEG preview of the current photo with all adjustments. Use view "before" to see the unedited photo, or "both" for before and after. Use region to inspect a detail (normalized 0..1 rectangle of the output frame). Depending on the user’s privacy settings, areas may be blurred or covered, or the image may be replaced by colour statistics. Edit from what is visible and keep the user’s privacy settings.',
    inputSchema: {
      type: 'object',
      properties: {
        max_size: { type: 'integer', minimum: 256, maximum: 2048, default: 1024, description: 'Long edge in pixels' },
        view: { type: 'string', enum: ['after', 'before', 'both'], default: 'after' },
        region: {
          type: 'object',
          properties: { x: num('', 0, 1), y: num('', 0, 1), w: num('', 0.02, 1), h: num('', 0.02, 1) },
          required: ['x', 'y', 'w', 'h'],
        },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'set_adjustments',
    title: 'Set global adjustments',
    description: [
      'Changes global adjustments of the current photo. Only the keys you pass change; everything else stays. Values are clamped to their ranges. Each call is one undo step.',
      'Keys: exposure -5..5 (EV); temp, tint, contrast, highlights, shadows, whites, blacks, texture, clarity, dehaze, vibrance, saturation -100..100;',
      'skinSmooth, skinUnify, skinWhiten, faceSlim, eyeBrighten, teethWhiten 0..100, skinRuddy -50..50;',
      'sharpenAmount 0..150, sharpenRadius 0.5..3, sharpenDetail, sharpenMasking, noiseLuminance, noiseLumDetail, noiseColor 0..100;',
      'vignetteAmount -100..100, vignetteMidpoint, vignetteFeather, vignetteHighlights 0..100, vignetteRoundness -100..100; grainAmount, grainSize, grainRoughness 0..100; lensDistortion, lensVignette, chromaticAberration -100..100;',
      'bgBlur (background blur behind the AI subject), glowSoft (soft diffuse glow), glowBloom (highlight bloom), glowSize 0..100; presetIntensity 0..150.',
      'Light effects (all 0 = off): flareAmount, flareRainbow, flareGhosts, flareSize, flareDust, leakAmount, raysAmount, raysLength, raysThreshold, starAmount, starLength, starRainbow, streakAmount, streakLength, glintThreshold, bokehHighlights, rimAmount, rimWidth, rimFeather, rimSat 0..100; leakHue, streakHue, rimHue, rimAngle 0..360 (rimAngle: direction the light comes from, 0 right, 90 top); starAngle 0..180; starPoints 4|6|8; bokehShape "circle"|"hexagon"|"heart" (needs bgBlur > 0); lightX, lightY -0.5..1.5 = light source position in the cropped frame (0..1 is inside).',
      'Clean-up: antialias (smooth jagged edges), deband (remove banding in skies/fog) 0..100.',
      'hsl: { red|orange|yellow|green|aqua|blue|purple|magenta: { hue, sat, lum -100..100 } }.',
      'colorGrading: { shadows|midtones|highlights|global: { hue 0..360, sat 0..100, lum -100..100 }, blending 0..100, balance -100..100 }.',
      'toneCurve: { parametricHighlights|parametricLights|parametricDarks|parametricShadows -100..100, rgb|r|g|b: [{x,y} 0..1, 2-16 points, x ascending] }.',
      'lut cannot be set here and is ignored with a note (use apply_preset). reset_first clears the applied LUT together with the other global adjustments; masks and crop stay.',
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        adjustments: { type: 'object', description: 'Partial adjustments, e.g. {"exposure":0.3,"highlights":-40,"hsl":{"blue":{"sat":-20}}}' },
        reset_first: { type: 'boolean', default: false, description: 'Reset all global adjustments before applying. This also clears an applied LUT. Masks and crop stay.' },
        label: { type: 'string', maxLength: 60, description: 'Short history label describing the change' },
        return_preview: { type: 'boolean', default: true, description: 'Also return a 768px preview of the result' },
      },
      required: ['adjustments'],
    },
  },
  {
    name: 'list_presets',
    title: 'List presets',
    description: 'Lists built-in, user and imported LUT presets with their descriptions. category "lut" = imported 3D LUT; applying it resets other global adjustments like any preset; preset intensity scales the LUT.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'apply_preset',
    title: 'Apply preset',
    description: 'Applies a preset to the current photo (replaces global adjustments, keeps masks and crop). An imported LUT preset is uploaded before the returned preview, so that preview includes the LUT.',
    inputSchema: {
      type: 'object',
      properties: { preset_id: { type: 'string' }, return_preview: { type: 'boolean', default: true } },
      required: ['preset_id'],
    },
  },
  {
    name: 'auto_tone',
    title: 'Auto tone',
    description: 'Runs the app\'s automatic correction (VRChat style by default: meters on the avatar, protects emissive highlights).',
    inputSchema: { type: 'object', properties: { return_preview: { type: 'boolean', default: true } } },
  },
  {
    name: 'add_mask',
    title: 'Add local mask',
    description:
      'Adds a local adjustment mask. AI kinds are detected automatically (may take several seconds the first time): subject, background, sky, person, faceSkin, bodySkin, hair, eyebrows, sclera, iris, lips, teeth, clothes, vegetation, water, mountain, architecture, ground. Geometric kinds: radial (ellipse) and linear (gradient from full effect at x1,y1 to none at x2,y2). Coordinates are normalized 0..1 on the uncropped photo.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string' },
        adjustments: LOCAL_ADJ_SCHEMA,
        name: { type: 'string', maxLength: 40 },
        inverted: { type: 'boolean', default: false },
        amount: num('Mask strength', 0, 100),
        radial: {
          type: 'object',
          properties: {
            cx: num('', 0, 1),
            cy: num('', 0, 1),
            rx: num('Radius relative to width', 0.01, 1),
            ry: num('Radius relative to height', 0.01, 1),
            angle: num('Degrees', -180, 180),
            feather: num('', 0, 100),
          },
        },
        linear: {
          type: 'object',
          properties: { x1: num('', 0, 1), y1: num('', 0, 1), x2: num('', 0, 1), y2: num('', 0, 1) },
        },
        return_preview: { type: 'boolean', default: true },
      },
      required: ['kind', 'adjustments'],
    },
  },
  {
    name: 'update_mask',
    title: 'Update mask',
    description: 'Changes a mask\'s adjustments (merged), strength, visibility, inversion or name.',
    inputSchema: {
      type: 'object',
      properties: {
        mask_id: { type: 'string' },
        adjustments: LOCAL_ADJ_SCHEMA,
        amount: num('', 0, 100),
        enabled: { type: 'boolean' },
        inverted: { type: 'boolean' },
        name: { type: 'string', maxLength: 40 },
        return_preview: { type: 'boolean', default: true },
      },
      required: ['mask_id'],
    },
  },
  {
    name: 'delete_mask',
    title: 'Delete mask',
    description: 'Removes a mask from the current photo.',
    inputSchema: { type: 'object', properties: { mask_id: { type: 'string' } }, required: ['mask_id'] },
    annotations: { destructiveHint: true },
  },
  {
    name: 'undo',
    title: 'Undo',
    description: 'Undoes the last edit on the current photo.',
    inputSchema: { type: 'object', properties: { steps: { type: 'integer', minimum: 1, maximum: 50, default: 1 } } },
  },
  {
    name: 'redo',
    title: 'Redo',
    description: 'Redoes an undone edit on the current photo.',
    inputSchema: { type: 'object', properties: { steps: { type: 'integer', minimum: 1, maximum: 50, default: 1 } } },
  },
  {
    name: 'set_photo_marks',
    title: 'Rate, flag or tag a photo',
    description: 'Sets rating (0-5), flag (picked / rejected / none) and adds or removes tags by name. Unknown tag names are created.',
    inputSchema: {
      type: 'object',
      properties: {
        photo_id: { type: 'string', description: 'Defaults to the current photo' },
        rating: { type: 'integer', minimum: 0, maximum: 5 },
        flag: { type: 'string', enum: ['picked', 'rejected', 'none'] },
        add_tags: { type: 'array', items: { type: 'string', maxLength: 24 }, maxItems: 10 },
        remove_tags: { type: 'array', items: { type: 'string', maxLength: 24 }, maxItems: 10 },
      },
    },
  },
  {
    name: 'save_photo',
    title: 'Save edits',
    description: 'Saves the edits of the current photo to its sidecar file next to the original. The original image is never modified.',
    inputSchema: { type: 'object', properties: {} },
  },
];

const INSTRUCTIONS = [
  `${BRAND.name} is a non-destructive photo editor, mostly used for VRChat screenshots.`,
  'Workflow: get_editor_state -> get_preview -> make changes (set_adjustments / apply_preset / add_mask) -> look at the returned preview -> refine.',
  'Photo edits are undoable and only affect the sidecar file; the original image is never modified. Photo edits are not saved until save_photo or the user saves.',
  'Comic workflow: comic_list_templates -> comic_create_project -> list_photos -> comic_set_panel_image -> comic_add_text -> comic_get_preview -> comic_export_png. comic_get_state reads the live document. Comic changes autosave; use comic_undo/comic_redo for their separate history.',
  'Use comic_* tools for comics. The existing get_preview, undo and redo tools always target photo adjustments and can switch to Develop. Comic coordinates are page pixels, with angles in degrees. Respect missing-image errors and close open UI dialogs before comic edits.',
  'Prefer small, deliberate changes and check the preview after each step. VRChat lighting is often emissive: protect highlights before raising exposure.',
  'The user can see every change live in the app window.',
  'livecam_* tools remote-control the VRChat camera through VirtualLens2 and appear only when the user allows it. Call livecam_get_state first; ask the user to open the in-game camera when it is closed. Any manual input by the user stops a camera move: do not fight it.',
  'Users can disable individual tools in Settings > AI Access. Only call tools currently advertised by tools/list; refresh the list after changing tool settings.',
].join(' ');

function createMcpServer({ getToken, callTool, onRequest, version, getDisabledTools = () => [], isToolAvailable = () => true }) {
  const toolListed = name => {
    const disabled = getDisabledTools();
    if (disabled !== undefined && !Array.isArray(disabled)) return false;
    return (disabled === undefined || !disabled.includes(name)) && isToolAvailable(name);
  };
  let server = null;
  let state = { running: false, port: 0, error: null };

  const send = (res, code, body, headers = {}) => {
    const text = body === undefined ? '' : JSON.stringify(body);
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
    res.end(text);
  };
  const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

  const authorized = (req) => {
    const token = getToken();
    const h = String(req.headers.authorization || '');
    const m = h.match(/^Bearer\s+(.+)$/i);
    if (!token || !m) return false;
    const a = Buffer.from(m[1].trim());
    const b = Buffer.from(token);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };

  async function handleMessage(msg) {
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return rpcError(msg && msg.id, -32600, 'Invalid request');
    }
    const isNotification = msg.id === undefined || msg.id === null;
    if (isNotification) return null;
    const { id, method, params } = msg;
    try {
      if (method === 'initialize') {
        const asked = params && params.protocolVersion;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: BRAND.mcpServerId, title: BRAND.name, version },
            instructions: INSTRUCTIONS,
          },
        };
      }
      if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
      if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS.filter(t => toolListed(t.name)) } };
      if (method === 'tools/call') {
        const name = params && params.name;
        if (!TOOLS.some((t) => t.name === name)) return rpcError(id, -32602, `Unknown tool: ${name}`);
        const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        try {
          if (!isToolAvailable(name)) throw new Error(`Tool "${name}" is not available: the user has not allowed AI to control Live Cam (Settings > AI Access > Tools > Live Cam), or VirtualLens2 mode is off.`);
          if (!toolListed(name)) throw new Error(`Tool "${name}" is disabled in Settings > AI Access.`);
          const result = await callTool(name, args);
          return { jsonrpc: '2.0', id, result };
        } catch (err) {
          // 工具执行错误按 MCP 规范放在结果里（isError），让 AI 能看到原因并调整
          return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: String((err && err.message) || err) }], isError: true } };
        }
      }
      return rpcError(id, -32601, `Method not found: ${method}`);
    } catch (err) {
      return rpcError(id, -32603, String((err && err.message) || err));
    }
  }

  function onHttp(req, res) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      return send(res, 400, { error: 'Bad request URL' });
    }
    if (url.pathname !== '/mcp') return send(res, 404, { error: 'Not found' });
    // 只接受本机地址，防止 DNS 重绑定；浏览器发起的跨站请求一律拒绝
    const host = String(req.headers.host || '').replace(/:\d+$/, '');
    if (host !== '127.0.0.1' && host !== 'localhost') return send(res, 403, { error: 'Forbidden host' });
    if (req.headers.origin) return send(res, 403, { error: 'Browser origins are not allowed' });
    if (!authorized(req)) return send(res, 401, { error: 'Missing or invalid token' }, { 'WWW-Authenticate': 'Bearer' });
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' });

    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        send(res, 413, rpcError(null, -32600, 'Request too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', async () => {
      if (res.writableEnded) return;
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return send(res, 400, rpcError(null, -32700, 'Parse error'));
      }
      onRequest && onRequest();
      const list = Array.isArray(body) ? body : [body];
      const out = [];
      for (const m of list) {
        const r = await handleMessage(m);
        if (r) out.push(r);
      }
      if (!out.length) return send(res, 202);
      send(res, 200, Array.isArray(body) ? out : out[0]);
    });
  }

  let lifecycle = Promise.resolve();
  const stopNow = () => new Promise((resolve) => {
    if (!server) {
      state = { ...state, running: false };
      return resolve();
    }
    const s = server;
    server = null;
    state = { ...state, running: false };
    s.close(() => resolve());
    s.closeAllConnections && s.closeAllConnections();
  });

  return {
    start(port) {
      const next = lifecycle.catch(() => {}).then(async () => {
        if (server && state.port === port && state.running) return state;
        await stopNow();
        return await new Promise((resolve) => {
          const s = http.createServer(onHttp);
          s.requestTimeout = CALL_TIMEOUT + 10000;
          s.once('error', (err) => {
            state = { running: false, port, error: err.code === 'EADDRINUSE' ? 'port_in_use' : String(err.message) };
            server = null;
            resolve(state);
          });
          s.listen(port, '127.0.0.1', () => {
            server = s;
            state = { running: true, port, error: null };
            resolve(state);
          });
        });
      });
      lifecycle = next;
      return next;
    },
    stop() {
      const next = lifecycle.catch(() => {}).then(() => stopNow());
      lifecycle = next;
      return next;
    },
    status: () => state,
  };
}

module.exports = { createMcpServer, CALL_TIMEOUT, TOOL_NAMES: TOOLS.map((t) => t.name) };
