import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { Room } from '../worker/index.mjs';

const key = 'af'.repeat(32);
const owner = createHash('sha256').update(key).digest('hex');

class Socket {
  readyState = WebSocket.OPEN;
  messages = [];

  constructor(role) {
    this.role = role;
    this.state = { role, stage: 'hello' };
  }

  deserializeAttachment() { return this.state; }
  serializeAttachment(state) { this.state = state; }
  send(message) { this.messages.push(JSON.parse(message)); }
  close(code) {
    this.closeCode = code;
    this.readyState = WebSocket.CLOSED;
  }
}

function roomFixture(storage = { get: () => undefined, put() {} }) {
  const host = new Socket('host');
  const guest = new Socket('guest');
  let scheduled = null;
  globalThis.WebSocketRequestResponsePair ??= class {};
  const room = new Room({
    storage: {
      kv: storage,
      sql: { exec: () => ({ toArray: () => [{ owner }] }) },
      getAlarm: () => scheduled,
      setAlarm: time => { scheduled = time; }
    },
    setWebSocketAutoResponse() {},
    getWebSockets: role => [host, guest].filter(socket => socket.readyState === WebSocket.OPEN &&
      (!role || socket.role === role))
  }, {});
  const send = (socket, body) => room.webSocketMessage(socket, JSON.stringify(body));
  return { host, guest, send };
}

test('an address does not authorize a host or bypass the consent decision', async () => {
  const { host, send } = roomFixture();
  await send(host, { type: 'hello', key: '00'.repeat(32) });
  assert.equal(host.closeCode, 1008);
  assert.equal(host.messages.length, 0);

  const fixture = roomFixture();
  await fixture.send(fixture.host, { type: 'hello', key });
  await fixture.send(fixture.guest, { type: 'hello', wants: 'control' });
  const { id } = fixture.guest.state;
  await fixture.send(fixture.guest, { type: 'description', id, description: { type: 'offer', sdp: 'mock' } });
  assert.deepEqual(fixture.host.messages.map(message => message.type), ['ready', 'request']);
  await fixture.send(fixture.host, { type: 'reject', id });
  assert.equal(fixture.guest.messages.at(-1).reason, 'The request was declined.');
  assert.equal(fixture.host.state.stage, 'ready');
});

test('guest roles, requested access, and revocation constrain signaling', async () => {
  const { host, guest, send } = roomFixture();
  await send(host, { type: 'hello', key });
  await send(guest, { type: 'hello', wants: 'view' });
  const { id } = guest.state;
  await send(guest, { type: 'approve', id, permissions: { files: true } });
  assert.equal(guest.state.stage, 'pending');
  await send(host, { type: 'approve', id, permissions: { pointer: true, keyboard: true, text: true } });
  assert.deepEqual(guest.messages.at(-1).permissions,
    { pointer: false, keyboard: false, audio: false, text: true, files: false });

  await send(guest, { type: 'description', id, description: { type: 'answer', sdp: 'invalid role' } });
  assert.equal(host.messages.at(-1).type, 'start');
  await send(guest, { type: 'description', id, description: { type: 'offer', sdp: 'valid role' } });
  assert.equal(host.messages.at(-1).description.sdp, 'valid role');
  await send(host, { type: 'permissions', id, permissions: { text: false } });
  await send(host, { type: 'permissions', id, permissions: { text: true, files: true } });
  assert.equal(guest.messages.at(-1).permissions.text, false);
  assert.equal(guest.messages.at(-1).permissions.files, false);
});

test('each side can negotiate once and a host can answer only after an offer', async () => {
  const { host, guest, send } = roomFixture();
  await send(host, { type: 'hello', key });
  await send(guest, { type: 'hello', wants: 'view' });
  const { id } = guest.state;
  await send(host, { type: 'approve', id });
  const description = (type, sdp) => ({ type: 'description', id, description: { type, sdp } });
  await send(host, description('answer', 'early'));
  assert.equal(guest.messages.at(-1).type, 'start');
  await send(guest, description('offer', 'first offer'));
  await send(host, description('answer', 'first answer'));
  await send(guest, description('offer', 'repeated offer'));
  await send(host, description('answer', 'repeated answer'));
  assert.equal(host.messages.at(-1).description.sdp, 'first offer');
  assert.equal(guest.messages.at(-1).description.sdp, 'first answer');
});

test('a room limits repeated prompts after requests are declined', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const entries = new Map();
  const store = { get: key => entries.get(key), put: (key, value) => entries.set(key, value) };
  for (let i = 0; i < 6; i++) {
    const { host, guest, send } = roomFixture(store);
    await send(host, { type: 'hello', key });
    await send(guest, { type: 'hello', wants: 'control' });
    assert.equal(host.messages.at(-1).type, 'request');
    await send(host, { type: 'reject', id: guest.state.id });
  }
  const busy = roomFixture(store);
  await busy.send(busy.host, { type: 'hello', key });
  await busy.send(busy.guest, { type: 'hello', wants: 'control' });
  assert.equal(busy.guest.messages.at(-1).type, 'unavailable');
  assert.equal(busy.host.messages.at(-1).type, 'ready');

  context.mock.timers.tick(60_000);
  const recovered = roomFixture(store);
  await recovered.send(recovered.host, { type: 'hello', key });
  await recovered.send(recovered.guest, { type: 'hello', wants: 'control' });
  assert.equal(recovered.host.messages.at(-1).type, 'request');
});
