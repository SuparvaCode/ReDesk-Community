module.exports = function signalOrigin(value, allowLoopback = false) {
  const url = URL.parse(value ?? '');
  const loopback = allowLoopback && url?.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!url || (url.protocol !== 'https:' && !loopback) || url.pathname !== '/' ||
      url.search || url.hash || url.username || url.password) {
    throw new Error('Set REDESK_SIGNAL_URL to the viewer’s HTTPS origin, without credentials or a path.');
  }
  return url.origin;
};
