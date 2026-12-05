import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequest } from '../pages/functions/download.js';

globalThis.FixedLengthStream = class extends TransformStream {
  constructor(length) {
    let received = 0;
    super({
      transform(chunk, controller) {
        received += chunk.byteLength;
        controller.enqueue(chunk);
      },
      flush() { assert.equal(received, length); }
    });
  }
};

const parts = ['abcd', 'efgh', 'ijkl'];
const assets = Object.fromEntries(parts.map((data, index) => ['/part-' + index, data]));
const manifest = {
  filename: 'ReDesk-Setup.exe', size: 12, sha256: 'test-etag',
  parts: Object.entries(assets).map(([path, data]) => ({ path, size: data.length }))
};

async function download(headers, method) {
  const pending = [];
  const response = await onRequest({
    request: new Request('https://example.com/download', { headers, method }),
    env: { ASSETS: { fetch: url => Promise.resolve(url.pathname === '/installer/manifest.json'
      ? Response.json(manifest) : new Response(assets[url.pathname])) } },
    waitUntil: promise => pending.push(promise)
  });
  const body = await response.text();
  await Promise.all(pending);
  return { status: response.status, headers: response.headers, body };
}

test('a range can span installer parts and a suffix can resume the last bytes', async () => {
  const partial = await download({ Range: 'bytes=2-9', 'If-Range': '"test-etag"' });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('Content-Range'), 'bytes 2-9/12');
  assert.equal(partial.headers.get('Content-Length'), '8');
  assert.equal(partial.body, 'cdefghij');

  const suffix = await download({ Range: 'bytes=-2' });
  assert.equal(suffix.status, 206);
  assert.equal(suffix.body, 'kl');
  assert.equal((await download({ Range: 'bytes=12-' })).status, 416);
});

test('full downloads and HEAD retain their normal installer metadata', async () => {
  const full = await download({ Range: 'bytes=3-', 'If-Range': '"old-etag"' });
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('Content-Length'), '12');
  assert.equal(full.headers.get('ETag'), '"test-etag"');
  assert.equal(full.body, 'abcdefghijkl');

  const head = await download(undefined, 'HEAD');
  assert.equal(head.headers.get('Accept-Ranges'), 'bytes');
  assert.equal(head.headers.get('Content-Length'), '12');
  assert.equal(head.body, '');
});
