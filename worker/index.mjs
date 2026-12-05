const privateKey = /^[a-f0-9]{64}$/;
const helloTimeout = 10_000;
const requestTimeout = 60_000;
const requestLimit = 6;
const flags = ['pointer', 'keyboard', 'audio', 'text', 'files'];
const stun = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] }];
const json = (body, status = 200) => Response.json(body, {
  status, headers: { 'Cache-Control': 'no-store' }
});

async function hash(value) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
    byte => byte.toString(16).padStart(2, '0')).join('');
}

function room(env, code) {
  return env.ROOMS.get(env.ROOMS.idFromName(code));
}

function allowedOrigin(origin, env) {
  if (!origin || origin === 'redesk-community://app' || origin === env.VIEWER_ORIGIN) return true;
  if (env.LOCAL_DEV !== 'true') return false;
  const candidate = URL.parse(origin);
  return candidate?.origin === origin && candidate.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(candidate.hostname);
}

async function register(req, env) {
  const body = await readJSON(req);
  if (typeof body?.key !== 'string' || !privateKey.test(body.key)) return json({ error: 'Invalid device key.' }, 400);
  const owner = await hash(body.key);
  for (let attempt = 0; attempt < 8; attempt++) {
    const digest = attempt === 0 ? owner : await hash(owner + ':' + attempt);
    const code = (BigInt('0x' + digest.slice(0, 16)) % 9_000_000_000n + 1_000_000_000n).toString();
    const claim = await room(env, code).fetch('https://room/claim', { method: 'POST', body: owner });
    if (claim.ok) return json({ address: code });
    if (claim.status !== 409) break;
  }
  return json({ error: 'Address allocation failed. Try again.' }, 503);
}

async function readJSON(req) {
  if (!req.body) return null;
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let data = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 1024) {
      await reader.cancel();
      return null;
    }
    data += decoder.decode(value, { stream: true });
  }
  try { return JSON.parse(data + decoder.decode()); } catch { return null; }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin');
    const address = url.pathname.match(/^\/api\/rooms\/([0-9]{10})$/)?.[1];
    if (!allowedOrigin(origin, env)) return json({ error: 'Origin is not allowed.' }, 403);
    const cors = response => {
      if (origin) {
        response.headers.set('Access-Control-Allow-Origin', origin);
        response.headers.set('Vary', 'Origin');
      }
      return response;
    };
    if (req.method === 'OPTIONS' && ['/api/device', '/api/health'].includes(url.pathname))
      return cors(new Response(null, { status: 204, headers: {
        'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '3600'
      } }));
    if (req.method === 'GET' && url.pathname === '/api/health')
      return cors(json({ ok: true }));
    const ip = req.headers.get('CF-Connecting-IP') || 'local';
    if (req.method === 'POST' && url.pathname === '/api/device') {
      if (!(await env.REGISTER_LIMIT.limit({ key: ip })).success) return cors(json({ error: 'Try again in a minute.' }, 429));
      try {
        return cors(await register(req, env));
      } catch (error) {
        console.error(error.message);
        return cors(json({ error: 'Device registration is temporarily unavailable.' }, 503));
      }
    }
    if (req.method === 'GET' && address && req.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const role = url.searchParams.get('role');
      if (role !== 'host' && role !== 'guest') return json({ error: 'Invalid session role.' }, 400);
      if (!(await env.JOIN_LIMIT.limit({ key: ip })).success) return json({ error: 'Try again in a minute.' }, 429);
      return room(env, address).fetch(new Request('https://room/socket?role=' + role, req));
    }
    return json({ error: 'Route not found.' }, 404);
  }
};

function cleanLabel(label) {
  const value = typeof label === 'string' ? label.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, 36) : '';
  return value || 'Guest';
}

export class Room {
  constructor(ctx) {
    this.ctx = ctx;
    this.budgets = new WeakMap();
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS identity (id INTEGER PRIMARY KEY, owner TEXT NOT NULL)');
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  owner() {
    return this.ctx.storage.sql.exec('SELECT owner FROM identity WHERE id = 1').toArray()[0]?.owner;
  }

  state(socket) {
    return socket?.deserializeAttachment();
  }

  tag(role) {
    return this.ctx.getWebSockets(role).find(socket => socket.readyState === WebSocket.OPEN &&
      ['ready', 'pending', 'active'].includes(this.state(socket)?.stage));
  }

  send(socket, body) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(body));
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/claim' && req.method === 'POST') {
      const digest = await req.text();
      if (!privateKey.test(digest)) return json({}, 400);
      this.ctx.storage.sql.exec('INSERT OR IGNORE INTO identity (id, owner) VALUES (1, ?)', digest);
      return json({}, this.owner() === digest ? 200 : 409);
    }
    if (url.pathname !== '/socket') return json({}, 404);
    const role = url.searchParams.get('role');
    const pair = new WebSocketPair();
    if (!this.owner() || (role === 'guest' && !this.tag('host'))) {
      pair[1].accept();
      this.send(pair[1], { type: 'unavailable', reason: 'That address is offline.' });
      pair[1].close(1000);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (this.ctx.getWebSockets(role).length >= 4) {
      pair[1].accept();
      this.send(pair[1], { type: 'unavailable', reason: 'This device is busy.' });
      pair[1].close(1000);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    this.ctx.acceptWebSocket(pair[1], [role]);
    pair[1].serializeAttachment({ role, stage: 'hello', deadline: Date.now() + helloTimeout });
    await this.queueAlarm();
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async queueAlarm() {
    const list = this.ctx.getWebSockets().map(socket => this.state(socket)?.deadline).filter(Boolean);
    const next = list.length ? Math.min(...list) : null;
    const current = await this.ctx.storage.getAlarm();
    if (next !== null && (current === null || current > next)) await this.ctx.storage.setAlarm(next);
  }

  async alarm() {
    const now = Date.now();
    for (const socket of this.ctx.getWebSockets()) {
      const state = this.state(socket);
      if (!state?.deadline || state.deadline > now) continue;
      if (state.stage === 'pending') this.end('The request timed out.');
      else socket.close(1008, 'Hello timeout');
    }
    await this.queueAlarm();
  }

  async hello(socket, state, message) {
    if (message.type !== 'hello') return socket.close(1008, 'Hello required');
    if (state.role === 'host') {
      const key = message.key;
      if (typeof key !== 'string' || !privateKey.test(key) || await hash(key) !== this.owner())
        return socket.close(1008, 'Invalid device key');
      if (this.tag('host')) return socket.close(1008, 'Already online');
      socket.serializeAttachment({ role: 'host', stage: 'ready' });
      this.send(socket, { type: 'ready' });
      return;
    }
    const host = this.tag('host');
    const hostState = this.state(host);
    if (!host || hostState.stage !== 'ready') {
      this.send(socket, { type: 'unavailable', reason: host ? 'This device is busy.' : 'That address is offline.' });
      return socket.close(1000);
    }
    const now = Date.now();
    const storage = this.ctx.storage.kv;
    const requests = (storage.get('recentGuestRequests') ?? []).filter(time => time > now - requestTimeout);
    if (requests.length >= requestLimit) {
      this.send(socket, { type: 'unavailable', reason: 'Too many requests for this device. Try again in a minute.' });
      return socket.close(1008);
    }
    storage.put('recentGuestRequests', [...requests, now]);
    const id = crypto.randomUUID();
    const deadline = now + requestTimeout;
    const wants = message.wants === 'control' ? 'control' : 'view';
    const label = cleanLabel(message.label);
    socket.serializeAttachment({ role: 'guest', stage: 'pending', id, deadline, wants });
    host.serializeAttachment({ role: 'host', stage: 'pending', id, wants });
    this.send(host, { type: 'request', id, label, wants });
    this.send(socket, { type: 'waiting', id });
    await this.queueAlarm();
  }

  end(reason) {
    const host = this.tag('host');
    const guest = this.tag('guest');
    if (host && this.state(host).stage !== 'ready') {
      host.serializeAttachment({ role: 'host', stage: 'ready' });
      this.send(host, { type: 'ended', reason });
    }
    if (guest) {
      guest.serializeAttachment({ role: 'guest', stage: 'closed' });
      this.send(guest, { type: 'ended', reason });
      guest.close(1000);
    }
  }

  async webSocketMessage(socket, raw) {
    if (typeof raw !== 'string' || raw.length > 52_000) return socket.close(1009, 'Message too large');
    const second = Math.floor(Date.now() / 1000);
    let budget = this.budgets.get(socket);
    if (!budget || budget.second !== second) {
      budget = { second, count: 0 };
      this.budgets.set(socket, budget);
    }
    if (++budget.count > 60) return socket.close(1008, 'Too many messages');
    let message;
    try { message = JSON.parse(raw); } catch { return socket.close(1007, 'Invalid message'); }
    if (!message || typeof message !== 'object' || Array.isArray(message)) return;
    const state = this.state(socket);
    if (state.stage === 'hello') return this.hello(socket, state, message);
    if (!state.id || message.id !== state.id) return;
    if (message.type === 'end') return this.end('The other side ended the session.');

    if (state.role === 'host' && state.stage === 'pending') {
      if (message.type === 'reject') return this.end('The request was declined.');
      if (message.type !== 'approve') return;
      const guest = this.tag('guest');
      if (!guest || this.state(guest).id !== state.id || this.state(guest).deadline <= Date.now())
        return this.end('The request is no longer available.');
      const permissions = Object.fromEntries(flags.map(flag => [flag, message.permissions?.[flag] === true &&
        (!['pointer', 'keyboard'].includes(flag) || state.wants === 'control')]));
      socket.serializeAttachment({ ...state, stage: 'active', permissions });
      guest.serializeAttachment({ role: 'guest', stage: 'active', id: state.id });
      const start = { type: 'start', id: state.id, permissions, iceServers: stun };
      this.send(socket, start);
      this.send(guest, start);
      return;
    }

    if (state.stage !== 'active') return;
    const target = this.tag(state.role === 'host' ? 'guest' : 'host');
    if (this.state(target)?.id !== state.id) return;
    if (state.role === 'host' && message.type === 'permissions') {
      const permissions = Object.fromEntries(flags.map(flag => [flag, state.permissions[flag] && message.permissions?.[flag] === true]));
      socket.serializeAttachment({ ...state, permissions });
      this.send(target, { type: 'permissions', id: state.id, permissions });
    }
    if (message.type === 'candidate' && typeof message.candidate?.candidate === 'string' &&
        message.candidate.candidate.length <= 3000) this.send(target, message);
    if (message.type === 'description' && !state.descriptionSent && typeof message.description?.sdp === 'string' &&
        message.description.type === (state.role === 'host' ? 'answer' : 'offer')) {
      if (state.role === 'host' && !this.state(target).descriptionSent) return;
      socket.serializeAttachment({ ...state, descriptionSent: true });
      const { type, sdp } = message.description;
      this.send(target, { type: 'description', id: state.id, description: { type, sdp } });
    }
  }

  webSocketClose(socket) {
    const state = this.state(socket);
    if (!state || ['hello', 'closed'].includes(state.stage)) return;
    socket.serializeAttachment({ role: state.role, stage: 'closed' });
    if (state.id) this.end('The other device disconnected.');
  }

  webSocketError(socket) {
    this.webSocketClose(socket);
    if (socket.readyState === WebSocket.OPEN) socket.close(1011, 'Signal connection closed');
  }
}
