import { decorate, icon } from './icons.mjs';
import { Peer } from './rtc.mjs';
import { Transfers } from './transfer.mjs';
import { bindShell } from './shell.mjs';

const $ = selector => document.querySelector(selector);
const desk = window.desk;
const endpoint = desk ? await desk.server() : window.location.origin;
const codeDigits = value => value.replace(/[^0-9]/g, '').slice(0, 10);
const formatCode = value => (value.match(/^(.{1,3})(.{1,3})?(.{1,4})?$/)?.slice(1).filter(Boolean) || []).join(' ');
const permissionInfo = {
  pointer: ['Mouse and touch', 'Move, click, and scroll on the shared display.'],
  keyboard: ['Keyboard', 'Type and use shortcuts in your open apps.'],
  audio: ['System audio', 'Hear audio playing on this computer.'],
  text: ['Text snippets', 'Send text to each other and copy it manually.'],
  files: ['File transfers', 'Exchange files with a save prompt.']
};
const names = { access: 'Remote access', history: 'Recent sessions', session: 'Remote session', help: 'Help & shortcuts' };
const video = $('#video');
const accessDialog = $('#request-dialog');
let hostSocket, outgoing, incoming, current, address, retry, toastTimer;
let hostConnecting = false;
let available = !!desk && localStorage.getItem('available') !== 'false';
let viewerCapturing = false;
let healthCheck;
let retryDelay = 1200;
let history = [];
try { history = JSON.parse(localStorage.getItem('connections')) || []; } catch { /* Empty history. */ }
if (!Array.isArray(history)) history = [];
let displayName = localStorage.getItem('display-name') || (desk ? 'Windows computer' : 'Browser guest');

decorate();
$('#host-card').hidden = !desk;
$('#install-card').hidden = !!desk;
if (!desk && window.location.protocol === 'http:') {
  $('#installer').hidden = true;
  $('#installer-hint').textContent = 'Start the local Windows app to share your screen.';
}
$('#host-settings').hidden = !desk;
$('#profile-title').textContent = desk ? 'This computer' : 'Browser viewer';
$('#display-name').value = displayName;
$('#availability').checked = available;

function notify(text) {
  clearTimeout(toastTimer);
  const node = $('#toast');
  node.textContent = text;
  node.hidden = false;
  toastTimer = setTimeout(() => { node.hidden = true; }, 4300);
}

function serviceNotice(text) {
  const notice = $('#service-notice');
  if (notice.textContent !== text) notice.textContent = text;
}

function hostStatus(ready, label = '') {
  const status = $('#host-state');
  if (status.textContent !== label) status.textContent = label;
  $('#copy-address').disabled = !ready;
  $('#address').textContent = ready ? formatCode(address) : '––– ––– ––––';
}

function setView(page) {
  if ((current || outgoing) && page !== 'session') {
    notify('End the active session before switching screens.');
    return false;
  }
  for (const section of document.querySelectorAll('[data-view]')) section.hidden = section.dataset.view !== page;
  for (const button of document.querySelectorAll('.sidebar-nav [data-page], .help-link')) {
    if (button.dataset.page === page) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  $('.shell').dataset.page = page;
  document.title = 'ReDesk Community · ' + names[page];
  return true;
}

bindShell({
  desk,
  hostBusy: () => Boolean(incoming || current?.role === 'host'),
  navigate: page => {
    const view = page === 'new' ? 'access' : page;
    if (!setView(view)) return;
    if (page === 'new') $('#join-address').focus();
    else $(`[data-view="${view}"] h1`)?.focus();
  }
});

function drawHistory() {
  for (const [container, limit] of [[$('#recent-list'), 3], [$('#full-history'), 20]]) {
    container.replaceChildren();
    for (const item of history.slice(0, limit)) {
      if (!item || typeof item.address !== 'string' || !/^\d{10}$/.test(item.address)) continue;
      const row = document.createElement('li');
      row.className = 'history-item';
      const badge = document.createElement('span');
      badge.className = 'empty-icon';
      badge.append(icon('monitor'));
      const title = document.createElement('strong');
      title.textContent = formatCode(item.address);
      const date = document.createElement('time');
      const when = new Date(item.date);
      if (Number.isFinite(when.getTime())) {
        date.dateTime = when.toISOString();
        date.textContent = when.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button secondary';
      button.append('Connect', icon('arrow-right'));
      button.setAttribute('aria-label', 'Connect to ' + formatCode(item.address));
      button.addEventListener('click', () => {
        if (!setView('access')) return;
        $('#join-address').value = formatCode(item.address);
        clearAddressError();
        $('#connect').focus();
      });
      row.append(badge, title, date, button);
      container.append(row);
    }
    if (!container.childElementCount) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      const badge = document.createElement('span');
      badge.className = 'empty-icon';
      badge.append(icon('clock'));
      const copy = document.createElement('span');
      const title = document.createElement('strong');
      title.textContent = 'No recent sessions';
      const help = document.createElement('small');
      help.textContent = 'Devices you connect to will appear here.';
      copy.append(title, help);
      empty.append(badge, copy);
      container.append(empty);
    }
  }
  $('#clear-history').disabled = history.length === 0;
}

function saveHistory(code) {
  history = [{ address: code, date: new Date().toISOString() }, ...history.filter(item => item.address !== code)].slice(0, 20);
  localStorage.setItem('connections', JSON.stringify(history));
  drawHistory();
}

drawHistory();
$('#clear-history').addEventListener('click', () => {
  history = [];
  localStorage.removeItem('connections');
  drawHistory();
  notify('Session history cleared.');
});

$('#name-form').addEventListener('submit', event => {
  event.preventDefault();
  const value = $('#display-name').value.trim();
  if (!value) return $('#display-name').focus();
  displayName = value;
  localStorage.setItem('display-name', value);
  const feedback = $('#name-feedback');
  feedback.textContent = 'Display name saved.';
  feedback.hidden = false;
});

async function copy(value) {
  if (desk) await desk.copy(value);
  else await navigator.clipboard.writeText(value);
}
$('#copy-address').addEventListener('click', async () => {
  if (!address) return;
  try { await copy(address); notify('Your address was copied.'); }
  catch { notify('Select the address to copy it manually.'); }
});

function signal(socket, message) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function openSocket(code, role, hello, onMessage, onClose) {
  const url = new URL('/api/rooms/' + code, endpoint);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('role', role);
  const socket = new WebSocket(url);
  let timer;
  let pong = Date.now();
  let queue = Promise.resolve();
  const connectLimit = setTimeout(() => socket.close(), 14_000);
  socket.onopen = () => {
    clearTimeout(connectLimit);
    signal(socket, { ...hello, type: 'hello' });
    timer = setInterval(() => {
      if (Date.now() - pong > 65_000) return socket.close();
      socket.send('ping');
    }, 20_000);
  };
  socket.onmessage = event => {
    if (event.data === 'pong') { pong = Date.now(); return; }
    queue = queue.then(() => onMessage(JSON.parse(event.data), socket)).catch(error => {
      console.warn('Session state error', error);
      socket.close();
    });
  };
  socket.onclose = () => {
    clearInterval(timer);
    clearTimeout(connectLimit);
    queue.finally(() => onClose(socket));
  };
  return socket;
}

function scheduleHost() {
  if (!available) return;
  clearTimeout(retry);
  retry = setTimeout(() => void connectHost(), retryDelay);
  retryDelay = Math.min(30_000, retryDelay * 2);
}

async function connectHost() {
  if (!available || hostSocket || hostConnecting) return;
  hostConnecting = true;
  hostStatus(false);
  try {
    const key = await desk.deviceKey(localStorage.getItem('device-key'));
    localStorage.removeItem('device-key');
    if (!address) {
      const response = await fetch(endpoint + '/api/device', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }), signal: AbortSignal.timeout(12_000)
      });
      if (!response.ok) throw new Error('Device registration unavailable');
      const data = await response.json();
      if (!/^\d{10}$/.test(data.address)) throw new Error('Unexpected device address');
      address = data.address;
    }
    if (!available) return hostStatus(false, 'Incoming requests are off.');
    hostSocket = openSocket(address, 'host', { key }, hostMessage, socket => {
      if (hostSocket !== socket) return;
      hostSocket = null;
      hostStatus(false, available ? 'Trying to reconnect…' : 'Incoming requests are off.');
      if (incoming || current?.role === 'host') finish('This computer lost its signaling connection.');
      scheduleHost();
    });
  } catch (error) {
    console.warn('ReDesk registration failed', error);
    hostStatus(false, available ? 'Address unavailable. Retrying…' : 'Incoming requests are off.');
    scheduleHost();
  } finally {
    hostConnecting = false;
  }
}

function permissionsList(container, permissions, onChange, live = false) {
  container.querySelectorAll('.permission').forEach(element => element.remove());
  for (const [flag, [title, description]] of Object.entries(permissionInfo)) {
    if (!(flag in permissions)) continue;
    const label = document.createElement('label');
    label.className = 'permission';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = flag;
    input.checked = permissions[flag];
    input.disabled = live && !permissions[flag];
    if (onChange) input.addEventListener('change', () => onChange(flag, input.checked, input));
    const text = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = title;
    const detail = document.createElement('small');
    detail.textContent = description;
    text.append(name, detail);
    label.append(input, text);
    container.append(label);
  }
}

async function hostMessage(message, socket) {
  if (socket !== hostSocket) return;
  if (message.type === 'ready') {
    retryDelay = 1200;
    hostStatus(true);
    healthCheck?.abort();
    serviceNotice('');
    return;
  }
  if (message.type === 'request') {
    if (!available || incoming || current || outgoing) {
      signal(socket, { type: 'reject', id: message.id });
      return;
    }
    if ($('#settings-dialog').open) $('#settings-dialog').close();
    const request = { id: message.id, label: message.label, socket, role: 'host' };
    incoming = request;
    $('#guest-name').textContent = message.label;
    $('#requested-access').textContent = message.wants === 'control' ? 'viewing and control' : 'screen sharing';
    const needsControl = message.wants === 'control';
    permissionsList($('#request-permissions'), {
      ...(needsControl ? { pointer: false, keyboard: false } : {}),
      audio: false, text: false, files: false
    });
    $('#display-list').replaceChildren();
    $('#allow-request').disabled = true;
    accessDialog.showModal();
    try {
      const displays = await desk.displays();
      if (incoming !== request) return;
      for (const display of displays) {
        const option = document.createElement('option');
        option.value = String(display.id);
        option.textContent = display.label + ' · ' + display.size + (display.primary ? ' · Primary' : '');
        option.selected = display.primary;
        $('#display-list').append(option);
      }
      $('#allow-request').disabled = !displays.length;
    } catch { notify('The available displays could not be listed.'); }
    return;
  }
  if (message.type === 'ended' && (incoming || current?.role === 'host')) return finish(message.reason);
  if (message.type === 'start' && incoming?.id === message.id && incoming.stream)
    return startSession(incoming, message);
  if (current?.role === 'host' && current.id === message.id) return current.peer.receive(message);
}

$('#request-form').addEventListener('submit', async event => {
  event.preventDefault();
  const request = incoming;
  if (!request) return accessDialog.close();
  if (event.submitter.value !== 'allow') {
    signal(request.socket, { type: 'reject', id: request.id });
    finish();
    return;
  }
  const permissions = Object.fromEntries(Array.from($('#request-permissions').querySelectorAll('input'),
    input => [input.name, input.checked]));
  const displayId = Number($('#display-list').value);
  accessDialog.close();
  try {
    await desk.prepare({ id: request.id, displayId, permissions });
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 60 }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: permissions.audio === true
    });
    if (incoming !== request) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    request.stream = stream;
    if (!stream.getAudioTracks().length) permissions.audio = false;
    stream.getVideoTracks()[0].addEventListener('ended', () => {
      if (incoming === request || current === request) endLocal('Screen sharing was stopped.');
    }, { once: true });
    $('#session-title').textContent = 'Sharing with ' + request.label;
    $('#session-status').textContent = 'Connecting securely…';
    setView('session');
    signal(request.socket, { type: 'approve', id: request.id, permissions });
  } catch (error) {
    console.warn('Screen capture unavailable', error);
    if (incoming !== request) return;
    signal(request.socket, { type: 'reject', id: request.id });
    finish('Screen sharing did not start. Try the request again.');
  }
});

accessDialog.addEventListener('cancel', () => {
  if (!incoming) return;
  signal(incoming.socket, { type: 'reject', id: incoming.id });
  finish();
});

desk?.onStop(() => {
  if (incoming || current?.role === 'host') endLocal('Screen sharing stopped.');
});

$('#availability').addEventListener('change', event => {
  available = event.target.checked;
  localStorage.setItem('available', String(available));
  if (available) return void connectHost();
  clearTimeout(retry);
  if (incoming || current?.role === 'host') endLocal();
  hostSocket?.close();
  hostSocket = null;
  hostStatus(false, 'Incoming requests are off.');
});

const joinField = $('#join-address');
joinField.addEventListener('input', () => {
  const before = codeDigits(joinField.value.slice(0, joinField.selectionStart)).length;
  const formatted = formatCode(codeDigits(joinField.value));
  if (formatted !== joinField.value) {
    joinField.value = formatted;
    let caret = 0;
    while (caret < formatted.length && codeDigits(formatted.slice(0, caret)).length < before) caret++;
    joinField.setSelectionRange(caret, caret);
  }
  clearAddressError();
});

function clearAddressError() {
  const error = $('#address-error');
  error.hidden = true;
  error.textContent = '';
  joinField.removeAttribute('aria-invalid');
}

function addressError(text) {
  $('#address-error').textContent = text;
  $('#address-error').hidden = false;
  joinField.setAttribute('aria-invalid', 'true');
  joinField.focus();
}

$('#connect-form').addEventListener('submit', event => {
  event.preventDefault();
  const code = codeDigits(joinField.value);
  if (code.length !== 10) return addressError('Enter all 10 digits.');
  if (code === address) return addressError('Enter the address of another computer.');
  if (incoming || current || outgoing) return;
  clearAddressError();
  const state = { role: 'guest', address: code };
  outgoing = state;
  const wants = $('#request-control').checked ? 'control' : 'view';
  state.socket = openSocket(code, 'guest', { wants, label: displayName }, guestMessage, socket => {
    if (outgoing?.socket === socket || current?.socket === socket)
      finish('Could not reach the other computer. Check the address and try again.');
  });
  $('#session-title').textContent = formatCode(code);
  $('#session-status').textContent = 'Sending connection request…';
  setView('session');
});

async function guestMessage(message, socket) {
  const state = outgoing || current;
  if (state?.socket !== socket) return;
  if (message.type === 'waiting') {
    healthCheck?.abort();
    serviceNotice('');
    state.id = message.id;
    $('#session-status').textContent = 'Waiting for the other person to approve.';
    return;
  }
  if (message.type === 'unavailable' || message.type === 'ended') return finish(message.reason);
  if (message.id !== state.id) return;
  if (message.type === 'start' && outgoing === state) return startSession(state, message);
  if (message.type === 'permissions') return updatePermissions(state, message.permissions);
  return state.peer?.receive(message);
}

function renderFile(message, accepting = false) {
  $('#file-status').textContent = message;
  $('#accept-file').hidden = $('#decline-file').hidden = !accepting;
}

async function startSession(state, message) {
  incoming = outgoing = null;
  current = state;
  state.permissions = message.permissions;
  const guest = state.role === 'guest';
  $('#session-status').textContent = 'Establishing the WebRTC connection…';
  $('#session-title').textContent = guest ? formatCode(state.address) : 'Sharing with ' + state.label;
  state.peer = new Peer({
    role: state.role, stream: state.stream, permissions: state.permissions, iceServers: message.iceServers,
    signal: value => signal(state.socket, { ...value, id: state.id }),
    onState: status => void connectionState(state, status),
    onStream: stream => { if (current === state) video.srcObject = stream; },
    onCode: code => {
      if (current !== state) return;
      $('#verification').textContent = 'Session verification code ' + code + ' · Compare on both devices';
      $('#verification').hidden = false;
    },
    onMessage: (value, label) => peerMessage(state, value, label),
    onInputClose: () => {
      if (current === state && state.role === 'host') desk.input(state.id, { type: 'release' });
      if (current === state && state.role === 'guest') releaseInputs(true);
    },
    onChannel: channel => {
      if (current !== state || !state.permissions.files) return channel.close();
      state.transfers = new Transfers(channel, renderFile);
      renderFile('Choose a file or wait for an incoming transfer.');
    }
  });
  state.connectTimer = setTimeout(() => {
    if (current === state && !state.connected) endLocal('A direct connection could not be established.');
  }, 35_000);
  $('#viewer').hidden = $('#viewer-tools').hidden = !guest;
  $('#host-tools').hidden = guest;
  if (!guest) {
    permissionsList($('#live-permissions'), state.permissions, (flag, checked, input) => {
      if (checked) return;
      input.disabled = true;
      const reduced = { ...state.permissions, [flag]: false };
      void desk.revoke(state.id, reduced);
      if (flag === 'audio') state.peer.dropAudio();
      updatePermissions(state, reduced);
      signal(state.socket, { type: 'permissions', id: state.id, permissions: reduced });
    }, true);
  }
  updatePermissions(state, message.permissions);
  setView('session');
  await state.peer.start();
}

function updatePermissions(state, permissions) {
  state.permissions = permissions;
  const control = permissions.pointer || permissions.keyboard;
  if (!control) releaseInputs(true);
  $('#access-label').replaceChildren(icon('shield'), control ? 'Control allowed' : 'View only');
  $('#control-toggle').hidden = !control;
  if (!permissions.audio) {
    video.muted = true;
    activeButton($('#sound-toggle'), false, 'Unmute', 'volume');
  }
  $('#sound-toggle').hidden = !permissions.audio;
  $('#exchange').hidden = !permissions.text && !permissions.files;
  $('#text-tool').hidden = !permissions.text;
  $('#file-tool').hidden = !permissions.files;
  if (!permissions.files) state.transfers?.close();
  if (!permissions.text) {
    $('#received-text').hidden = true;
    $('#received-value').textContent = '';
  }
}

async function connectionState(state, status) {
  if (current !== state) return;
  if (status === 'connected') {
    clearTimeout(state.connectTimer);
    clearTimeout(state.disconnectTimer);
    if (state.role === 'host' && !(await desk.activate(state.id).catch(() => false))) {
      if (current === state) endLocal('The sharing controls could not be started.');
      return;
    }
    if (current !== state) return;
    if (!state.connected && state.role === 'guest') saveHistory(state.address);
    state.connected = true;
    $('#session-status').textContent = state.role === 'host' ? 'Your screen is being shared.' : 'Connected · Encrypted WebRTC';
  } else if (status === 'disconnected') {
    $('#session-status').textContent = 'Connection interrupted…';
    releaseInputs(true);
    if (state.role === 'host') desk.input(state.id, { type: 'release' });
    state.disconnectTimer = setTimeout(() => {
      if (current === state) endLocal('The peer connection was lost.');
    }, 8000);
  } else if (status === 'failed') {
    endLocal('The network could not establish a direct connection.');
  }
}

function peerMessage(state, value, label) {
  if (current !== state || !value || typeof value !== 'object') return;
  if (label === 'desk' && value.type === 'text' && state.permissions.text &&
      typeof value.text === 'string' && value.text.length <= 16_384) {
    $('#received-value').textContent = value.text;
    $('#received-text').hidden = false;
    return;
  }
  if (state.role !== 'host' || !state.connected) return;
  if (label === 'pointer' && value.type === 'move' && Number.isSafeInteger(value.sequence) &&
      value.sequence > (state.sequence ?? 0) && state.permissions.pointer) {
    state.sequence = value.sequence;
    desk.input(state.id, value);
  }
  if (label !== 'desk') return;
  if (value.type === 'release' || (value.type === 'key' && state.permissions.keyboard)) desk.input(state.id, value);
  if (['button', 'wheel'].includes(value.type) && state.permissions.pointer) {
    if (Number.isSafeInteger(value.sequence)) state.sequence = Math.max(state.sequence ?? 0, value.sequence);
    desk.input(state.id, value);
  }
}

function activeButton(button, pressed, text, name) {
  button.setAttribute('aria-pressed', String(pressed));
  button.replaceChildren(icon(name), text);
}

function releaseInputs(disable) {
  if (current?.role === 'guest') current.peer?.send({ type: 'release' });
  if (disable) {
    viewerCapturing = false;
    activeButton($('#control-toggle'), false, 'Enable controls', 'keyboard');
  }
}

function finish(reason) {
  const state = current || incoming || outgoing;
  if (!state) return;
  if (accessDialog.open) accessDialog.close();
  releaseInputs(true);
  current = incoming = outgoing = null;
  clearTimeout(state.connectTimer);
  clearTimeout(state.disconnectTimer);
  state.transfers?.close();
  if (state.peer) state.peer.close();
  else for (const track of state.stream?.getTracks() || []) track.stop();
  if (state.role === 'guest') state.socket.close();
  else desk.stop();
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  video.srcObject = null;
  video.muted = true;
  $('#verification').hidden = true;
  $('#viewer').hidden = $('#viewer-tools').hidden = $('#host-tools').hidden = $('#exchange').hidden = true;
  $('#received-value').textContent = '';
  $('#received-text').hidden = true;
  $('#send-text').value = '';
  renderFile('');
  setView('access');
  if (reason) notify(reason);
}

function endLocal(reason = 'Session ended.') {
  const state = current || incoming || outgoing;
  if (state?.id) signal(state.socket, { type: 'end', id: state.id });
  finish(reason);
}
$('#end').addEventListener('click', () => endLocal());

$('#control-toggle').addEventListener('click', () => {
  if (viewerCapturing) return releaseInputs(true);
  if (!current?.connected) return notify('Wait for the connection to finish.');
  viewerCapturing = true;
  activeButton($('#control-toggle'), true, 'Release controls', 'keyboard');
  video.focus();
});
$('#sound-toggle').addEventListener('click', () => {
  video.muted = !video.muted;
  activeButton($('#sound-toggle'), !video.muted, video.muted ? 'Unmute' : 'Mute', 'volume');
  if (!video.muted) void video.play().catch(() => notify('Click the video to play audio.'));
});
$('#fullscreen').addEventListener('click', () => {
  const operation = document.fullscreenElement ? document.exitFullscreen() : video.requestFullscreen();
  void operation.catch(() => notify('Full screen is unavailable in this browser.'));
});

function point(event, outside = false) {
  if (!video.videoWidth || !video.videoHeight) return null;
  const rect = video.getBoundingClientRect();
  const scale = Math.min(rect.width / video.videoWidth, rect.height / video.videoHeight);
  const width = video.videoWidth * scale;
  const height = video.videoHeight * scale;
  const x = (event.clientX - rect.left - (rect.width - width) / 2) / width;
  const y = (event.clientY - rect.top - (rect.height - height) / 2) / height;
  if (!outside && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
  return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
}

let position, frame;
let sequence = 0;
video.addEventListener('pointermove', event => {
  if (!viewerCapturing || !current?.permissions.pointer) return;
  const coords = point(event, video.hasPointerCapture(event.pointerId));
  position = coords && { ...coords, sequence: ++sequence };
  if (!frame) frame = requestAnimationFrame(() => {
    frame = null;
    if (position && viewerCapturing && current?.permissions.pointer)
      current.peer.send({ type: 'move', ...position }, 'pointer');
  });
});
for (const name of ['pointerdown', 'pointerup']) video.addEventListener(name, event => {
  if (!viewerCapturing || !current?.permissions.pointer || event.button > 2) return;
  const down = name === 'pointerdown';
  const coords = point(event, !down);
  if (!coords) return;
  event.preventDefault();
  if (down) {
    video.focus();
    video.setPointerCapture(event.pointerId);
  }
  if (!current.peer.send({ type: 'button', button: event.button, down, sequence: ++sequence, ...coords }))
    releaseInputs(true);
});
video.addEventListener('pointercancel', () => releaseInputs(true));
video.addEventListener('contextmenu', event => { if (viewerCapturing) event.preventDefault(); });
video.addEventListener('wheel', event => {
  if (!viewerCapturing || !current?.permissions.pointer) return;
  const coords = point(event);
  if (!coords) return;
  event.preventDefault();
  const multiplier = event.deltaMode === 1 ? 30 : event.deltaMode === 2 ? 400 : 1;
  current.peer.send({ type: 'wheel', dx: event.deltaX * multiplier, dy: event.deltaY * multiplier,
    sequence: ++sequence, ...coords });
}, { passive: false });
for (const name of ['keydown', 'keyup']) video.addEventListener(name, event => {
  if (!viewerCapturing || !current?.permissions.keyboard) return;
  if (event.code === 'Escape') return releaseInputs(true);
  event.preventDefault();
  if (!current.peer.send({ type: 'key', code: event.code, down: name === 'keydown' })) releaseInputs(true);
});
video.addEventListener('blur', () => releaseInputs(true));
window.addEventListener('blur', () => releaseInputs(true));

$('#text-form').addEventListener('submit', event => {
  event.preventDefault();
  const field = $('#send-text');
  if (!current?.permissions.text || !current.peer.send({ type: 'text', text: field.value }))
    return notify('The text channel is still connecting.');
  field.value = '';
  notify('Text sent.');
});
$('#copy-text').addEventListener('click', async () => {
  try { await copy($('#received-value').textContent); notify('Text copied.'); }
  catch { notify('Select the received text to copy it manually.'); }
});
$('#send-file').addEventListener('change', event => {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file) return;
  try {
    if (!current?.transfers) throw new Error('The file channel is still connecting.');
    current.transfers.offer(file);
  } catch (error) { notify(error.message); }
});
$('#accept-file').addEventListener('click', () => void current?.transfers?.accept());
$('#decline-file').addEventListener('click', () => current?.transfers?.decline());

window.addEventListener('pagehide', () => {
  const state = current || incoming || outgoing;
  if (state?.id) signal(state.socket, { type: 'end', id: state.id });
  state?.peer?.close();
  state?.socket?.close();
  hostSocket?.close();
});

async function health() {
  healthCheck?.abort();
  const check = new AbortController();
  healthCheck = check;
  let reachable = false;
  try {
    const response = await fetch(endpoint + '/api/health', { signal: AbortSignal.any([check.signal, AbortSignal.timeout(8000)]) });
    reachable = response.ok;
  } catch { /* Show a notice below the connection form. */ }
  if (!check.signal.aborted) serviceNotice(reachable ? '' : 'Can’t reach ReDesk. Check your connection.');
}
void health();
if (available) void connectHost();
else if (desk) hostStatus(false, 'Incoming requests are off.');
window.addEventListener('online', () => { void health(); if (available) void connectHost(); });
window.addEventListener('offline', () => {
  healthCheck?.abort();
  serviceNotice('You’re offline. Check your network.');
});
