function byteRange(header, size) {
  const [, first, last] = /^bytes=(\d*)-(\d*)$/i.exec(header ?? '') ?? [];
  if (!first && !last) return null;
  if (!first && Number(last) === 0) return false;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return start <= end ? { start, end } : false;
}

export async function onRequest({ request, env, waitUntil }) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  const base = new URL(request.url);
  const info = await env.ASSETS.fetch(new URL('/installer/manifest.json', base));
  if (!info.ok) return new Response('The installer is unavailable.', { status: 503 });
  const { filename, size, sha256, parts } = await info.json();
  const headers = new Headers({
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': 'attachment; filename="' + filename + '"',
    'Content-Length': String(size),
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
    ETag: '"' + sha256 + '"'
  });
  if (request.method === 'HEAD') return new Response(null, { headers });
  const ifRange = request.headers.get('If-Range');
  const range = !ifRange || ifRange === headers.get('ETag')
    ? byteRange(request.headers.get('Range'), size) : null;
  if (range === false) return new Response(null, { status: 416, headers: {
    'Accept-Ranges': 'bytes', 'Content-Range': 'bytes */' + size, 'Cache-Control': 'no-cache'
  } });
  const start = range?.start ?? 0;
  const end = range?.end ?? size - 1;
  const length = end - start + 1;
  if (range) {
    headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
    headers.set('Content-Length', String(length));
  }

  let partOffset = 0;
  let index = 0;
  let reader;
  let skip = 0;
  let remaining = length;
  const body = new ReadableStream({
    async pull(controller) {
      while (remaining) {
        if (!reader) {
          const part = parts[index++];
          if (!part) throw new Error('The installer ended early.');
          skip = Math.max(start - partOffset, 0);
          partOffset += part.size;
          if (skip >= part.size) continue;
          const response = await env.ASSETS.fetch(new URL(part.path, base));
          if (!response.ok || !response.body) throw new Error('Installer part unavailable.');
          reader = response.body.getReader();
        }
        const { done, value } = await reader.read();
        if (done) {
          reader.releaseLock();
          reader = null;
        } else {
          const offset = Math.min(skip, value.byteLength);
          skip -= offset;
          const bytes = value.subarray(offset, offset + remaining);
          if (!bytes.byteLength) continue;
          controller.enqueue(bytes);
          remaining -= bytes.byteLength;
          return;
        }
      }
      controller.close();
      if (reader) await reader.cancel();
    },
    cancel(reason) { return reader?.cancel(reason); }
  });
  const { writable, readable } = new FixedLengthStream(length);
  waitUntil(body.pipeTo(writable).catch(() => {
    // A browser can cancel its download before the last part is sent.
  }));
  return new Response(readable, { status: range ? 206 : 200, headers });
}
