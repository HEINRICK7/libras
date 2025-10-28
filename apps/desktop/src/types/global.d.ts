import type { StartTranscriptionPayload } from '@modules/audio';
import type { SerializedAudioChunkPayload, TranscriptionRequestPayload, TranscriptionResult } from '@shared/index';

export interface SystemSourceDescriptor {
  id: string;
  name: string;
}

export interface VlibrasControl {
  play?: (text: string) => void;
  startWithText?: (text: string) => void;
  stop?: () => void;
}

export interface VlibrasWidget {
  getControl: () => VlibrasControl;
}

declare global {
  interface Window {
    desktopApi?: {
      audio: {
        listSystemSources: () => Promise<SystemSourceDescriptor[]>;
        startTranscription: (payload: StartTranscriptionPayload | undefined) => Promise<unknown>;
        stopTranscription: () => Promise<unknown>;
        processBuffer: (payload: TranscriptionRequestPayload) => Promise<TranscriptionResult>;
        onTranscriptionDelta: (listener: (payload: TranscriptionResult) => void) => () => void;
        enqueueChunk: (payload: SerializedAudioChunkPayload) => Promise<unknown>;
      };
    };
    VLibras?: {
      Widget: new (baseUrl: string) => VlibrasWidget;
    };
    __VLibrasWidget?: VlibrasWidget;
  }
}

export {};
