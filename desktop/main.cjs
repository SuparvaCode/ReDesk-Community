const {
  app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, powerMonitor,
  protocol, screen, session, desktopCapturer, safeStorage
} = require('electron');
const { link, readFile, open, rename, unlink, writeFile } = require('node:fs/promises');
const { dirname, join } = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const signalOrigin = require('./endpoint.cjs');

const signalURL = app.isPackaged
  ? signalOrigin(require('./endpoint.json').origin)
  : signalOrigin(process.env.REDESK_SIGNAL_URL ?? 'http://127.0.0.1:8787', true);
const origin = 'redesk-community://app';
const landing = origin + '/index.html';
const barURL = origin + '/sharing.html';
const root = join(__dirname, '..', 'web');
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png'
};
const assets = new Set([
  'index.html', 'sharing.html', 'sharing.mjs', 'styles.css', 'app.mjs',
  'rtc.mjs', 'transfer.mjs', 'icons.mjs', 'icon.png', 'theme.js', 'shell.mjs'
]);
const csp = "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; " +
  "script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; " +
  "connect-src 'self' " + signalURL + ' ' + signalURL.replace(/^http/, 'ws');
const titleBars = {
  dark: { color: '#161719', symbolColor: '#d3d4d5', height: 40 },
  light: { color: '#f5f3ef', symbolColor: '#363330', height: 40 }
};
const windowOptions = {
  autoHideMenuBar: true,
  backgroundColor: '#18191b',
  webPreferences: {
    preload: join(__dirname, 'preload.cjs'),
    contextIsolation: true, nodeIntegration: false, sandbox: true,
    webSecurity: true, devTools: !app.isPackaged, backgroundThrottling: false
  }
};
let main, bar, sharing, helper;
let inputBlocked = false;
let canShortcut = false;
let storedDeviceKey;
const sinks = new Map();

protocol.registerSchemesAsPrivileged([{ scheme: 'redesk-community', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true
} }]);
if (!app.isPackaged && process.env.REDESK_PROFILE) app.setPath('userData', process.env.REDESK_PROFILE);
// Prefer Chromium's hybrid WebRTC key agreement where the remote peer supports it.
const features = app.commandLine.getSwitchValue('enable-features');
app.commandLine.appendSwitch('enable-features', [features, 'WebRtcPqcForDtls'].filter(Boolean).join(','));

async function loadDeviceKey(legacyKey) {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('Windows key storage is unavailable.');
  const path = join(app.getPath('userData'), 'device-key.dpapi');
  const validKey = key => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);
  const decrypt = async bytes => {
    const { result } = await safeStorage.decryptStringAsync(bytes);
    if (!validKey(result)) throw new Error('Invalid stored device key.');
    return result;
  };
  const existing = await readFile(path).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing) return decrypt(existing);

  const key = validKey(legacyKey) ? legacyKey : randomBytes(32).toString('hex');
  const temp = path + '.' + randomUUID();
  await writeFile(temp, await safeStorage.encryptStringAsync(key), { flag: 'wx' });
  try {
    // Publish the complete encrypted file without replacing another instance's key.
    await link(temp, path);
    return key;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return decrypt(await readFile(path));
  } finally {
    await unlink(temp).catch(() => {});
  }
}

const keyboard = new Map([
  ['Backspace', [8]], ['Tab', [9]], ['Enter', [13]], ['NumpadEnter', [13, 1]],
  ['ShiftLeft', [160]], ['ShiftRight', [161]], ['ControlLeft', [162]], ['ControlRight', [163, 1]],
  ['AltLeft', [164]], ['AltRight', [165, 1]], ['Escape', [27]], ['Space', [32]],
  ['PageUp', [33, 1]], ['PageDown', [34, 1]], ['End', [35, 1]], ['Home', [36, 1]],
  ['ArrowLeft', [37, 1]], ['ArrowUp', [38, 1]], ['ArrowRight', [39, 1]], ['ArrowDown', [40, 1]],
  ['Insert', [45, 1]], ['Delete', [46, 1]], ['CapsLock', [20]], ['NumLock', [144, 1]],
  ['NumpadMultiply', [106]], ['NumpadAdd', [107]], ['NumpadSubtract', [109]],
  ['NumpadDecimal', [110]], ['NumpadDivide', [111, 1]],
  ['Semicolon', [186]], ['Equal', [187]], ['Comma', [188]], ['Minus', [189]],
  ['Period', [190]], ['Slash', [191]], ['Backquote', [192]], ['BracketLeft', [219]],
  ['Backslash', [220]], ['BracketRight', [221]], ['Quote', [222]], ['IntlBackslash', [226]]
]);
for (let i = 0; i < 26; i++) keyboard.set('Key' + String.fromCharCode(65 + i), [65 + i]);
for (let i = 0; i < 10; i++) {
  keyboard.set('Digit' + i, [48 + i]);
  keyboard.set('Numpad' + i, [96 + i]);
}
for (let i = 1; i <= 12; i++) keyboard.set('F' + i, [111 + i]);

function trusted(event, target, url) {
  return !!target && !target.isDestroyed() && event.sender === target.webContents &&
    event.senderFrame === event.sender.mainFrame && event.senderFrame.url === url;
}

function onMain(name, action) {
  ipcMain.handle('desk:' + name, (event, ...args) => {
    if (!trusted(event, main, landing)) throw new Error('Untrusted IPC sender');
    return action(...args);
  });
}

function guardWindow(window) {
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('will-attach-webview', event => event.preventDefault());
}

function openMain() {
  main = new BrowserWindow({
    ...windowOptions, title: 'ReDesk Community', width: 1136, height: 738,
    minWidth: 440, minHeight: 510, icon: join(root, 'icon.png'), show: false,
    titleBarStyle: 'hidden', titleBarOverlay: titleBars.dark
  });
  guardWindow(main);
  main.once('ready-to-show', () => main.show());
  main.webContents.on('render-process-gone', () => stop(true));
  main.on('closed', () => { stop(false); main = null; });
  main.loadURL(landing);
}

async function indicator(bounds, label) {
  const width = Math.min(416, bounds.width - 24);
  const indicatorWindow = new BrowserWindow({
    ...windowOptions, title: 'ReDesk screen sharing', width, height: 62,
    x: bounds.x + Math.round((bounds.width - width) / 2), y: bounds.y + 14,
    frame: false, skipTaskbar: true, alwaysOnTop: true, resizable: false,
    minimizable: false, maximizable: false, backgroundColor: '#202023', show: false
  });
  bar = indicatorWindow;
  guardWindow(bar);
  indicatorWindow.on('closed', () => {
    if (bar === indicatorWindow) {
      bar = null;
      stop(true);
    }
  });
  await indicatorWindow.loadURL(barURL);
  if (indicatorWindow.isDestroyed()) return;
  indicatorWindow.setAlwaysOnTop(true, 'screen-saver');
  indicatorWindow.webContents.send('desk:sharing', label);
  indicatorWindow.showInactive();
}

function finishHelper() {
  if (!helper) return;
  helper.stdin.end();
  helper = null;
  inputBlocked = false;
}

function stop(notify) {
  const previous = sharing;
  sharing = null;
  finishHelper();
  if (bar) {
    const oldBar = bar;
    bar = null;
    if (!oldBar.isDestroyed()) oldBar.destroy();
  }
  if (notify && previous && main && !main.isDestroyed()) main.webContents.send('desk:stopped');
}

function writeInput(line) {
  if (helper?.stdin.writable && !inputBlocked) {
    const child = helper;
    if (!child.stdin.write(line + '\n')) {
      inputBlocked = true;
      child.stdin.once('drain', () => { if (helper === child) inputBlocked = false; });
    }
  } else if (inputBlocked && line !== 'release') {
    stop(true);
  }
}

function startHelper() {
  const exe = app.isPackaged ? join(process.resourcesPath, 'ReDeskInput.exe') : join(__dirname, 'native', 'ReDeskInput.exe');
  const child = spawn(exe, [], { windowsHide: true, shell: false, stdio: ['pipe', 'ignore', 'ignore'] });
  helper = child;
  child.on('error', () => { if (helper === child) stop(true); });
  child.stdin.on('error', () => { if (helper === child) stop(true); });
  child.on('exit', () => { if (helper === child) stop(true); });
  for (const window of [main, bar]) {
    const handle = window.getNativeWindowHandle();
    writeInput('protect,' + (handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE()));
  }
}

function physicalPoint(event) {
  if (![event.x, event.y].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) return null;
  const { x, y, width, height } = sharing.bounds;
  return screen.dipToScreenPoint({
    x: x + Math.round(event.x * (width - 1)),
    y: y + Math.round(event.y * (height - 1))
  });
}

function inject(event) {
  if (event.type === 'release') {
    writeInput('release');
    return;
  }
  if (event.type === 'key' && sharing.permissions.keyboard) {
    const key = keyboard.get(event.code);
    if (key && typeof event.down === 'boolean') writeInput(['key', key[0], key[1] ?? 0, Number(event.down)].join(','));
    return;
  }
  if (!sharing.permissions.pointer) return;
  const point = physicalPoint(event);
  if (!point) return;
  if (event.type === 'move') writeInput(['move', point.x, point.y].join(','));
  if (event.type === 'button' && [0, 1, 2].includes(event.button) && typeof event.down === 'boolean')
    writeInput(['button', point.x, point.y, event.button, Number(event.down)].join(','));
  if (event.type === 'wheel' && Number.isFinite(event.dx) && Number.isFinite(event.dy)) {
    const step = value => Math.max(-6, Math.min(6, Math.round(value / 50) || Math.sign(value))) * 120;
    writeInput(['wheel', point.x, point.y, step(-event.dy), step(event.dx)].join(','));
  }
}

app.whenReady().then(() => {
  protocol.handle('redesk-community', async request => {
    const parsed = new URL(request.url);
    const file = parsed.pathname.slice(1);
    if (parsed.hostname !== 'app' || !assets.has(file)) return new Response(null, { status: 404 });
    return new Response(await readFile(join(root, file)), { headers: {
      'Content-Type': mime[file.slice(file.lastIndexOf('.'))], 'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff'
    } });
  });
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    callback(permission === 'display-capture' && webContents === main?.webContents && Boolean(sharing?.unclaimed));
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    return permission === 'display-capture' && webContents === main?.webContents && Boolean(sharing?.unclaimed);
  });
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const grant = sharing;
    if (!grant?.unclaimed || request.frame !== main?.webContents.mainFrame ||
        !request.userGesture || (request.audioRequested && !grant.permissions.audio)) return callback(null);
    grant.unclaimed = false;
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).catch(() => []);
    const source = sources.find(item => item.display_id === String(grant.displayId));
    if (sharing !== grant || !source) return callback(null);
    callback({ video: source, ...(request.audioRequested ? { audio: 'loopback' } : {}) });
  });
  session.defaultSession.on('will-download', event => event.preventDefault());
  canShortcut = globalShortcut.register('Control+Alt+Shift+F12', () => stop(true));
  powerMonitor.on('lock-screen', () => stop(true));
  powerMonitor.on('suspend', () => stop(true));
  for (const name of ['display-removed', 'display-metrics-changed']) screen.on(name, () => stop(true));
  openMain();
});

onMain('server', () => signalURL);
onMain('device-key', legacyKey => storedDeviceKey ??= loadDeviceKey(legacyKey).catch(error => {
  storedDeviceKey = undefined;
  throw error;
}));
onMain('theme', scheme => {
  if (scheme !== 'light' && scheme !== 'dark') return;
  main.setTitleBarOverlay(titleBars[scheme]);
});
onMain('displays', () => screen.getAllDisplays().map(display => ({
  id: display.id, label: display.label || 'Display', primary: display.id === screen.getPrimaryDisplay().id,
  size: Math.round(display.bounds.width * display.scaleFactor) + ' × ' +
    Math.round(display.bounds.height * display.scaleFactor)
})));

onMain('prepare', async (options) => {
  const { id, displayId, permissions } = options ?? {};
  const display = screen.getAllDisplays().find(item => item.id === displayId);
  if (sharing || typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || !display)
    throw new Error('Select an available display.');
  const grant = {
    id, displayId, bounds: display.bounds, unclaimed: true, active: false,
    permissions: Object.fromEntries(['pointer', 'keyboard', 'audio'].map(flag => [flag, permissions?.[flag] === true]))
  };
  sharing = grant;
  indicator(display.workArea, canShortcut ? 'Ctrl + Alt + Shift + F12' : 'Use Stop sharing to end the session')
    .catch(() => { if (sharing === grant) stop(true); });
});

onMain('activate', async (id) => {
  const grant = sharing;
  if (!grant || grant.id !== id || grant.unclaimed) return false;
  if (!bar || bar.isDestroyed()) {
    stop(true);
    return false;
  }
  grant.active = true;
  if (!helper && (grant.permissions.pointer || grant.permissions.keyboard)) startHelper();
  return true;
});

onMain('revoke', (id, permissions) => {
  if (sharing?.id !== id) return;
  const previous = sharing.permissions;
  sharing.permissions = Object.fromEntries(Object.keys(previous).map(flag => [flag, previous[flag] && permissions?.[flag] === true]));
  if ((previous.pointer && !sharing.permissions.pointer) || (previous.keyboard && !sharing.permissions.keyboard)) {
    if (helper?.stdin.writable) helper.stdin.write('release\n');
    if (!sharing.permissions.pointer && !sharing.permissions.keyboard) finishHelper();
  }
});

onMain('copy', value => {
  if (typeof value === 'string' && value.length <= 16_384) clipboard.writeText(value);
});

onMain('file-open', async name => {
  if (typeof name !== 'string' || !name || name.length > 160 || /[<>:"/\\|?*\p{C}]/u.test(name) ||
      /^(\.|\.\.|CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) throw new Error('Unsupported file name');
  const result = await dialog.showSaveDialog(main, { defaultPath: join(app.getPath('downloads'), name) });
  if (result.canceled || !result.filePath) return null;
  const id = randomUUID();
  const temp = join(dirname(result.filePath), '.redesk-' + id + '.part');
  const file = await open(temp, 'wx');
  sinks.set(id, { file, temp, path: result.filePath, writing: false });
  return id;
});

onMain('file-write', async (id, bytes) => {
  const sink = sinks.get(id);
  if (!sink || sink.writing || !(bytes instanceof Uint8Array) || bytes.byteLength > 16_384) throw new Error('Invalid file chunk');
  sink.writing = true;
  try { await sink.file.writeFile(bytes); }
  finally { sink.writing = false; }
});

async function closeSink(id, complete) {
  const sink = sinks.get(id);
  if (!sink) return;
  sinks.delete(id);
  try {
    await sink.file.close();
    if (complete) await rename(sink.temp, sink.path);
  } finally {
    await unlink(sink.temp).catch(() => {});
  }
}
onMain('file-close', (id, complete) => closeSink(id, complete === true));

ipcMain.on('desk:stop', event => {
  if (trusted(event, main, landing) || trusted(event, bar, barURL)) stop(true);
});
ipcMain.on('desk:input', (event, id, data) => {
  if (!trusted(event, main, landing) || !sharing?.active || sharing.id !== id || !data || typeof data !== 'object') return;
  inject(data);
});

app.on('before-quit', () => {
  stop(false);
  for (const id of sinks.keys()) void closeSink(id, false);
});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
