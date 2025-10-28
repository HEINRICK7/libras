export interface TranscriptionContext {
  sessionId: string;
  chunkIndex: number;
  audioFilePath: string;
}

export async function transcribeChunkWithModal(_context: TranscriptionContext): Promise<string> {
  // TODO: Integrar com Modal/WhisperX nesta função.
  return '[transcription pending]';
}
