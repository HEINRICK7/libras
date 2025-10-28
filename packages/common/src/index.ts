export type TranscriptionStatus = 'idle' | 'capturing' | 'transcribing' | 'ready' | 'error';

export interface TranscriptionResult {
  id: string;
  text: string;
  startedAt: number;
  completedAt?: number;
  status: TranscriptionStatus;
  errorMessage?: string;
  /**
   * Identificador do chunk que originou este trecho (quando aplicável).
   */
  chunkId?: string;
  /**
   * Indica se o trecho corresponde a um resultado final para o chunk atual.
   */
  isFinal?: boolean;
}

export interface AudioSourceOption {
  id: string;
  label: string;
  kind: 'system' | 'microphone';
  isDefault?: boolean;
}

export interface CaptureSettings {
  sourceId: string;
  chunkDurationMs: number;
  language: string;
}

export interface AudioChunkPayload {
  sessionId: string;
  chunkIndex: number;
  audioBlob: Blob;
}

export interface SerializedAudioChunkPayload {
  sessionId: string;
  chunkIndex: number;
  mimeType: string;
  buffer: Uint8Array;
}

export interface TranscriptionRequestPayload {
  buffer: Uint8Array;
  mimeType: string;
  language?: string;
  chunkId?: string;
}
