const { test } = require('node:test');
const assert = require('node:assert/strict');
const shadowban = require('../electron/shadowban.cjs');

function mockFetch(t, impl) {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  t.after(() => {
    globalThis.fetch = original;
  });
}

function jsonResponse(status, body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
  };
}

test('Anthropic native fetch sends expected headers/body and parses fenced JSON', async t => {
  let captured;
  mockFetch(t, async (url, init) => {
    captured = { url, init };
    return jsonResponse(200, {
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: '```json\n{"probability": 0.23, "reason": "Looks fine."}\n```' }],
    });
  });

  const result = await shadowban.detect({
    provider: 'anthropic',
    apiKey: 'sk-ant-test',
    image: 'ZmFrZQ==',
    lang: 'en',
  });

  assert.equal(captured.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(captured.init.method, 'POST');
  assert.equal(captured.init.headers['x-api-key'], 'sk-ant-test');
  assert.equal(captured.init.headers['anthropic-version'], '2023-06-01');
  assert.equal(captured.init.headers['Content-Type'], 'application/json');
  const body = JSON.parse(captured.init.body);
  assert.equal(body.model, shadowban.DEFAULT_MODELS.anthropic);
  assert.equal(body.max_tokens, 4000);
  assert.equal(body.messages[0].content[0].source.data, 'ZmFrZQ==');
  assert.equal(result.probability, 23);
  assert.equal(result.reason, 'Looks fine.');
  assert.equal(result.provider, 'anthropic');
});

test('Anthropic native fetch preserves all DetectError code mappings', async t => {
  const cases = [
    { name: '401 auth', impl: async () => jsonResponse(401, { error: 'unauthorized' }), code: 'auth' },
    { name: '403 auth', impl: async () => jsonResponse(403, { error: 'forbidden' }), code: 'auth' },
    { name: '429 rate', impl: async () => jsonResponse(429, { error: 'rate limit' }), code: 'rate' },
    { name: '404 model', impl: async () => jsonResponse(404, { error: 'not found' }), code: 'model' },
    { name: '500 http', impl: async () => jsonResponse(500, { error: 'server error' }), code: 'http' },
    {
      name: 'refusal',
      impl: async () => jsonResponse(200, { stop_reason: 'refusal', content: [] }),
      code: 'refusal',
    },
    {
      name: 'timeout',
      impl: async () => { throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); },
      code: 'timeout',
    },
    {
      name: 'network',
      impl: async () => { throw new TypeError('fetch failed'); },
      code: 'network',
    },
    {
      name: 'parse invalid json',
      impl: async () => jsonResponse(200, 'not-json'),
      code: 'parse',
    },
  ];

  for (const c of cases) {
    mockFetch(t, c.impl);
    await assert.rejects(
      () => shadowban.detect({ provider: 'anthropic', apiKey: 'sk-ant-test', image: 'ZmFrZQ==', lang: 'en' }),
      err => err instanceof shadowban.DetectError && err.code === c.code,
      c.name,
    );
  }

  await assert.rejects(
    () => shadowban.detect({ provider: 'anthropic', apiKey: '', image: 'ZmFrZQ==', lang: 'en' }),
    err => err instanceof shadowban.DetectError && err.code === 'nokey',
  );
});
