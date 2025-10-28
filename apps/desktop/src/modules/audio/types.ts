import type { AudioSourceOption, TranscriptionResult, TranscriptionStatus } from '@shared/index';

export interface AudioState {
  status: TranscriptionStatus;
  sources: AudioSourceOption[];
  activeSourceId?: string;
  preferredLanguage: string;
  transcription?: TranscriptionResult;
  error?: string;
  isLoadingSources: boolean;
}

export interface StartTranscriptionPayload {
  sourceId?: string;
  language?: string;
}
