import type { StartTranscriptionPayload } from '@modules/audio';
import type {
  AudioChunkPayload,
  SerializedAudioChunkPayload,
  TranscriptionRequestPayload,
  TranscriptionResult
} from '@shared/index';
import type { SystemSourceDescriptor } from '@src/types/global';

type DesktopApi = {
  audio: {
    listSystemSources: () => Promise<SystemSourceDescriptor[]>;
    startTranscription: (payload: StartTranscriptionPayload | undefined) => Promise<unknown>;
    stopTranscription: () => Promise<unknown>;
    processBuffer: (payload: TranscriptionRequestPayload) => Promise<TranscriptionResult>;
    onTranscriptionDelta: (listener: (payload: TranscriptionResult) => void) => () => void;
    enqueueChunk: (payload: SerializedAudioChunkPayload) => Promise<unknown>;
  };
};

const waitForDesktopApi = (timeoutMs = 5000): Promise<DesktopApi> =>
  new Promise((resolve, reject) => {
    if (window.desktopApi) {
      resolve(window.desktopApi as DesktopApi);
      return;
    }

    const timeoutId = window.setTimeout(() => {
      window.removeEventListener('desktop-api-ready', handler);
      reject(new Error('Integração Electron ainda não disponível.'));
    }, timeoutMs);

    const handler = () => {
      window.removeEventListener('desktop-api-ready', handler);
      window.clearTimeout(timeoutId);
      if (window.desktopApi) {
        resolve(window.desktopApi as DesktopApi);
      } else {
        reject(new Error('Integração Electron ainda não disponível.'));
      }
    };

    window.addEventListener('desktop-api-ready', handler);
  });

export const audioIpcService = {
  listSystemSources: async (): Promise<SystemSourceDescriptor[]> => {
    const api = await waitForDesktopApi();
    const response = await api.audio.listSystemSources();
    return response ?? [];
  },
  startTranscription: async (payload: StartTranscriptionPayload | undefined) => {
    const api = await waitForDesktopApi();
    await api.audio.startTranscription(payload);
  },
  stopTranscription: async () => {
    const api = await waitForDesktopApi();
    await api.audio.stopTranscription();
  },
  processBuffer: async (payload: TranscriptionRequestPayload): Promise<TranscriptionResult> => {
    const api = await waitForDesktopApi();
    return api.audio.processBuffer(payload);
  },
  onTranscriptionDelta: async (listener: (payload: TranscriptionResult) => void): Promise<() => void> => {
    const api = await waitForDesktopApi();
    return api.audio.onTranscriptionDelta(listener);
  },
  queueAudioChunk: async (payload: AudioChunkPayload): Promise<void> => {
    const api = await waitForDesktopApi();
    const arrayBuffer = await payload.audioBlob.arrayBuffer();
    await api.audio.enqueueChunk({
      sessionId: payload.sessionId,
      chunkIndex: payload.chunkIndex,
      mimeType: payload.audioBlob.type || 'audio/wav',
      buffer: new Uint8Array(arrayBuffer) as Uint8Array
    });
  }
};
