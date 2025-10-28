import { existsSync } from 'node:fs';
import { join } from 'path';
import type { SerializedAudioChunkPayload, TranscriptionRequestPayload, TranscriptionResult } from '@shared/index';
import { configureTranscriptionEngine, transcribeAudio } from './transcriptionEngine';
import { prepareAudioChunkRequest } from './audioChunkPipeline';

const electronModule = require('electron') as typeof import('electron') | string;

if (typeof electronModule === 'string' || !('app' in electronModule)) {
  console.info('[main] Electron module not ready, skipping bootstrap.');
} else {
  const { app, BrowserWindow, ipcMain, nativeTheme, session, desktopCapturer } = electronModule as typeof import('electron');
  const isDev = process.env.NODE_ENV === 'development';

  function resolvePreloadPath(): string {
    const basePath = join(__dirname, '../preload');
    const jsPath = join(basePath, 'index.js');
    if (existsSync(jsPath)) {
      return jsPath;
    }
    return join(basePath, 'index.mjs');
  }

  let mainWindow: Electron.BrowserWindow | null = null;

  async function createMainWindow(): Promise<Electron.BrowserWindow> {
    const preloadPath = resolvePreloadPath();

    const browserWindow = new BrowserWindow({
      width: 1280,
      height: 720,
      minWidth: 960,
      minHeight: 600,
      show: false,
      frame: false, // SEM MOLDURA para ficar transparente
      transparent: true, // TRANSPARENTE
      hasShadow: false,
      backgroundColor: '#00000000', // Fundo totalmente transparente
      webPreferences: {
        preload: preloadPath,
        sandbox: false
      }
    });

    mainWindow = browserWindow;

    if (isDev && process.env['ELECTRON_RENDERER_URL']) {
      await browserWindow.loadURL(process.env['ELECTRON_RENDERER_URL']);
      browserWindow.webContents.openDevTools({ mode: 'detach' });
    } else {
      await browserWindow.loadFile(join(__dirname, '../renderer/index.html'));
    }

    browserWindow.once('ready-to-show', () => {
      browserWindow.show();
    });

    return browserWindow;
  }

  function registerIpcHandlers(): void {
    ipcMain.handle('transcription:start', async (_event, payload: { language?: string } | undefined) => {
      if (payload?.language) {
        configureTranscriptionEngine({ defaultLanguage: payload.language });
      }
      return { ok: true };
    });

    ipcMain.handle('transcription:process-buffer', async (event, payload: TranscriptionRequestPayload) => {
      try {
        const buffer = Buffer.from(payload.buffer);
        const result: TranscriptionResult = await transcribeAudio(buffer, {
          chunkId: payload.chunkId,
          language: payload.language,
          mimeType: payload.mimeType,
          onUpdate: (update) => {
            event.sender.send('transcription:delta', update);
          }
        });
        return result;
      } catch (error) {
        throw new Error((error as Error).message);
      }
    });

    ipcMain.handle('transcription:stop', async () => {
      return { ok: true };
    });

    ipcMain.handle('audio:enqueue-chunk', async (_event, payload: SerializedAudioChunkPayload) => {
      const prepared = prepareAudioChunkRequest(payload);
      if (isDev) {
        console.debug('[main] Chunk preparado para upload', {
          sessionId: prepared.metadata.sessionId,
          chunkIndex: prepared.metadata.chunkIndex,
          bytes: prepared.metadata.byteLength
        });
      }

      return {
        ok: true,
        prepared: {
          url: prepared.url,
          method: prepared.method,
          headers: prepared.headers,
          metadata: prepared.metadata
        }
      };
    });

    ipcMain.handle('desktop:list-sources', async () => {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
        audio: true
      });
      return sources.map((source) => ({
        id: source.id,
        name: source.name
      }));
    });

    ipcMain.handle('window:set-overlay', async (_event, isOverlay: boolean) => {
      if (mainWindow) {
        // Remove frame quando em overlay para ficar mais limpo
        mainWindow.setBackgroundColor(isOverlay ? '#00000000' : '#00000000');
        // NÃO usa setIgnoreMouseEvents - CSS pointer-events cuida de tudo
      }
      return { ok: true };
    });

    ipcMain.handle('window:close', async () => {
      if (mainWindow) {
        mainWindow.close();
      }
      return { ok: true };
    });

    ipcMain.handle('window:minimize', async () => {
      if (mainWindow) {
        mainWindow.minimize();
      }
      return { ok: true };
    });

    ipcMain.handle('window:maximize', async () => {
      if (mainWindow) {
        if (mainWindow.isMaximized()) {
          mainWindow.unmaximize();
        } else {
          mainWindow.maximize();
        }
      }
      return { ok: true };
    });
  }

  app.whenReady().then(async () => {
    await session.defaultSession.setPermissionRequestHandler((_, __, callback) => {
      callback(true);
    });

    await createMainWindow();
    registerIpcHandlers();

    app.on('activate', async () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        await createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
