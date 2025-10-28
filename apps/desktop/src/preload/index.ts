import { contextBridge, ipcRenderer } from 'electron';
import type { TranscriptionResult } from '@shared/index';

type Invoker = (channel: string, ...args: unknown[]) => Promise<unknown>;

const safeInvoke: Invoker = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

type TranscriptionListener = (payload: TranscriptionResult) => void;

const transcriptionListeners = new Set<TranscriptionListener>();

ipcRenderer.on('transcription:delta', (_event, payload: TranscriptionResult) => {
  transcriptionListeners.forEach((listener) => listener(payload));
});

const api = {
  audio: {
    listSystemSources: () => safeInvoke('desktop:list-sources'),
    startTranscription: (payload: unknown) => safeInvoke('transcription:start', payload),
    stopTranscription: () => safeInvoke('transcription:stop'),
    processBuffer: (payload: unknown) => safeInvoke('transcription:process-buffer', payload),
    enqueueChunk: (payload: unknown) => safeInvoke('audio:enqueue-chunk', payload),
    onTranscriptionDelta: (listener: TranscriptionListener) => {
      transcriptionListeners.add(listener);
      return () => {
        transcriptionListeners.delete(listener);
      };
    }
  }
};

contextBridge.exposeInMainWorld('desktopApi', api);
contextBridge.exposeInMainWorld('electron', {
  ipcRenderer: {
    invoke: safeInvoke
  }
});

console.info('[preload] API exposta');
window.dispatchEvent(new Event('desktop-api-ready'));
