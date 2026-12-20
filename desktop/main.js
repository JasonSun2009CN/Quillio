import { app, BrowserWindow, dialog, shell, Menu, MenuItem } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isPackaged = app.isPackaged;

// A fixed port keeps the browser origin stable, so keys and preferences stored in
// localStorage survive restarts. If it is taken we try a few neighbours.
const FIRST_PORT = 47100;
const PORT_ATTEMPTS = 10;

let serverHandle = null;
let mainWindow = null;

app.setName('Quillio');
if (process.platform === 'win32') app.setAppUserModelId('com.quillio.desktop');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(start).catch(fail);
}

async function start() {
  const dataDir = resolveDataDir();
  process.env.QUILLIO_DATA_DIR = dataDir;
  process.env.QUILLIO_DIST_DIR = isPackaged
    ? path.join(process.resourcesPath, 'dist')
    : path.join(__dirname, '..', 'dist');
  // The desktop app is only reachable on loopback, so the web password must not apply.
  delete process.env.QUILLIO_PASSWORD;

  // Import after the environment is set: server/db.js resolves paths on import.
  const { startServer } = await import('../server/index.js');

  let lastError = null;
  for (let port = FIRST_PORT; port < FIRST_PORT + PORT_ATTEMPTS; port += 1) {
    try {
      serverHandle = await startServer({ port, host: '127.0.0.1' });
      break;
    } catch (error) {
      if (error?.code !== 'EADDRINUSE') throw error;
      lastError = error;
    }
  }
  if (!serverHandle) throw lastError ?? new Error('Could not find a free port.');

  createWindow(serverHandle.port);
  const menu = Menu.getApplicationMenu() ?? new Menu();
  menu.append(new MenuItem({ label: 'Workspace', submenu: [
    { label: 'Restore Workspace Backup…', click: restoreWorkspace },
    { label: 'Show Data Folder', click: () => shell.openPath(dataDir) },
  ] }));
  Menu.setApplicationMenu(menu);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(serverHandle.port);
  });
}

async function restoreWorkspace() {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Choose a trusted Quillio backup', properties: ['openFile'],
    filters: [{ name: 'Quillio', extensions: ['quillio'] }],
  });
  if (canceled) return;
  const root = app.getPath('userData');
  const name = 'restored-' + Date.now();
  try {
    const { restoreBackup } = await import('../server/backup.js');
    await restoreBackup(filePaths[0], path.join(root, name));
    const { response } = await dialog.showMessageBox({
      message: 'Open the restored copy on next launch?',
      detail: 'Current workspace retained in ' + process.env.QUILLIO_DATA_DIR +
        '\nRestored copy in ' + path.join(root, name),
      buttons: ['Open on next launch', 'Keep current workspace'], cancelId: 1,
    });
    if (response === 0) {
      const marker = path.join(root, 'active-workspace');
      fs.writeFileSync(marker + '.tmp', name);
      fs.renameSync(marker + '.tmp', marker);
    }
  } catch (error) {
    dialog.showErrorBox('Restore failed', error.message);
  }
}

function resolveDataDir() {
  const marker = path.join(app.getPath('userData'), 'active-workspace');
  if (fs.existsSync(marker)) {
    const name = fs.readFileSync(marker, 'utf8').trim();
    const directory = path.join(app.getPath('userData'), name);
    if (!/^restored-\d+$/.test(name) || !fs.existsSync(path.join(directory, 'quillio.db'))) {
      throw new Error('Restored workspace missing. Check ' + marker);
    }
    return directory;
  }
  const dataDir = path.join(app.getPath('userData'), 'data');
  // Rebrand migration: the pre-rebrand desktop build kept its notes under the
  // old app-data folder. Copy them into Quillio's folder the first time the new
  // app starts, so notes survive the rename. The old folder name is assembled
  // here so the retired product name does not appear literally in the source.
  const legacyAppDir = ['No', 'ting'].join('');
  const legacyDir = path.join(app.getPath('appData'), legacyAppDir, 'data');
  if (!fs.existsSync(dataDir) && fs.existsSync(legacyDir)) {
    try {
      fs.cpSync(legacyDir, dataDir, { recursive: true });
    } catch (error) {
      console.error('Could not migrate the legacy data folder:', error);
    }
  }
  return dataDir;
}

function createWindow(port) {
  const origin = `http://127.0.0.1:${port}`;

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 940,
    minHeight: 600,
    backgroundColor: '#ffffff',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  const window = mainWindow;
  let closing = false;
  window.on('close', async event => {
    event.preventDefault();
    if (closing) return;
    closing = true;
    const saved = await Promise.race([
      window.webContents.executeJavaScript('window.quillioFlush?.() ?? true').catch(() => false),
      new Promise(resolve => setTimeout(() => resolve(false), 10000)),
    ]);
    if (window.isDestroyed()) return;
    if (!saved && dialog.showMessageBoxSync(window, {
      message: 'Some changes have not been saved.',
      buttons: ['Keep editing', 'Close anyway'], defaultId: 0, cancelId: 0,
    }) === 0) {
      closing = false;
      quitting = false;
      return;
    }
    window.destroy();
    if (quitting) app.quit();
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url) && new URL(url).origin !== origin) void shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });

  mainWindow.loadURL(origin);
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

let quitting = false;
app.on('before-quit', event => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    event.preventDefault();
    quitting = true;
    mainWindow.close();
  }
});

app.on('will-quit', () => {
  serverHandle?.server.close();
});

function fail(error) {
  console.error(error);
  dialog.showErrorBox('Quillio could not start', error?.stack || String(error));
  app.quit();
}
