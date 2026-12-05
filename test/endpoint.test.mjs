import assert from 'node:assert/strict';
import test from 'node:test';
import signalOrigin from '../desktop/endpoint.cjs';

test('packaged deployments require an HTTPS origin', () => {
  assert.equal(signalOrigin('https://VIEWER.example:443/'), 'https://viewer.example');
  assert.throws(() => signalOrigin('https://viewer.example/path'));
  assert.throws(() => signalOrigin('https://viewer.example?query=1'));
  assert.throws(() => signalOrigin('https://example.net@viewer.example'));
  assert.throws(() => signalOrigin('http://127.0.0.1:8787'));
});

test('development can use a loopback Worker over HTTP', () => {
  assert.equal(signalOrigin('http://127.0.0.1:8787', true), 'http://127.0.0.1:8787');
  assert.throws(() => signalOrigin('http://127.0.0.1.example:8787', true));
});
