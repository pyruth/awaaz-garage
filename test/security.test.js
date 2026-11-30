'use strict';

// Small limits so the tests can reach them quickly. Set before the server loads.
process.env.RATE_CALLS_PER_10MIN = '3';
process.env.RATE_TURNS_PER_MIN = '50';

const test = require('node:test');
const assert = require('node:assert');
const { start } = require('../server/index');

let base;
let server;

test.before(async () => {
  server = await start(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const postJson = (path, body) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('Every response carries the security headers', async () => {
  for (const path of ['/', '/api/health', '/does-not-exist']) {
    const res = await fetch(base + path);
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/, path);
    assert.match(res.headers.get('content-security-policy'), /script-src 'self'/, path);
    assert.equal(res.headers.get('x-frame-options'), 'DENY', path);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', path);
    assert.match(res.headers.get('permissions-policy'), /microphone=\(self\)/, path);
  }
});

test('A plain form post from another site is refused', async () => {
  const res = await fetch(`${base}/api/call/start`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'lang=en',
  });
  assert.equal(res.status, 415);
});

test('Files outside the page folder cannot be read', async () => {
  for (const path of ['/../server/index.js', '/..%2fserver%2findex.js', '/%2e%2e/package.json']) {
    const res = await fetch(base + path);
    assert.ok([403, 404].includes(res.status), `${path} -> ${res.status}`);
    assert.doesNotMatch(await res.text(), /require\(|"scripts"/, path);
  }
});

test('Too large a request is refused', async () => {
  // The server stops reading at 10 KB: it answers 413 or simply drops the connection.
  const outcome = await postJson('/api/call/turn', { callId: 'x', text: 'a'.repeat(20000) }).then(
    (res) => res.status,
    () => 'dropped',
  );
  assert.ok(outcome === 413 || outcome === 'dropped', String(outcome));
});

test('One visitor cannot flood new calls', async () => {
  const statuses = [];
  for (let i = 0; i < 5; i++) statuses.push((await postJson('/api/call/start', { lang: 'en' })).status);
  assert.deepEqual(statuses, [200, 200, 200, 429, 429]);
  const res = await postJson('/api/call/start', { lang: 'en' });
  assert.match((await res.json()).error, /Too many calls/);
});

test('A call that loops forever is handed over, not kept open', async () => {
  // Uses the dialogue directly: the call limit above is already used up for this visitor.
  const dialogue = require('../server/dialogue');
  const call = dialogue.startCall('en');
  let r;
  for (let i = 0; i < 45 && (!r || r.agent.status === 'in_progress'); i++) {
    r = await dialogue.handleTurn(call.callId, i % 2 ? 'repeat' : 'my AC is not cooling');
    if (r.agent.step === 'car') r = await dialogue.handleTurn(call.callId, 'repeat');
  }
  assert.notEqual(r.agent.status, 'in_progress');
});

test('Behind a proxy, a faked x-forwarded-for does not change who the visitor is', () => {
  const { clientIp } = require('../server/security');
  const req = (headers) => ({ headers, socket: { remoteAddress: '10.0.0.1' } });
  process.env.TRUST_PROXY = '1';
  try {
    assert.equal(clientIp(req({ 'x-forwarded-for': '9.9.9.9, 203.0.113.7' })), '203.0.113.7');
    assert.equal(clientIp(req({ 'cf-connecting-ip': '198.51.100.2', 'x-forwarded-for': '9.9.9.9' })), '198.51.100.2');
  } finally {
    delete process.env.TRUST_PROXY;
  }
  // Without TRUST_PROXY the headers are ignored entirely.
  assert.equal(clientIp(req({ 'x-forwarded-for': '9.9.9.9', 'cf-connecting-ip': '9.9.9.9' })), '10.0.0.1');
});
