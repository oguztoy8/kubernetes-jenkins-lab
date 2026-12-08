const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('../app');

let base;

before(async () => {
  await new Promise((resolve) => server.listen(0, resolve)); // 0 = boş rastgele port
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

test('GET /health -> UP', async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'UP' });
});

test('GET / -> message + version', async () => {
  const res = await fetch(`${base}/`);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.ok(body.message);
  assert.match(body.version, /^\d+\.\d+\.\d+$/);
});

test('GET /yok -> 404', async () => {
  const res = await fetch(`${base}/yok`);
  assert.equal(res.status, 404);
});
