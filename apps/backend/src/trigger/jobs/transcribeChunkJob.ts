import { eventTrigger } from '@trigger.dev/sdk';
import { task } from '@trigger.dev/sdk/v3';
import { triggerClient } from '../client.js';
import { transcribeChunkWithModal } from '../../services/transcription.js';
import { updateChunkStatus } from '../../storage.js';

export interface TranscribeChunkPayload {
  sessionId: string;
  chunkIndex: number;
  audioFilePath: string;
}

export const transcribeChunkJob = triggerClient.defineJob({
  id: 'transcribe-chunk-job',
  name: 'Transcribe Chunk Job',
  version: '0.0.1',
  trigger: eventTrigger({
    name: 'audio.chunk.received'
  }),
  run: async (payload: TranscribeChunkPayload, io) => handleTranscription(payload, io)
});

export const transcribeChunkTask = task({
  id: 'transcribe-chunk-task',
  run: async (payload: TranscribeChunkPayload, context) =>
    handleTranscription(payload, {
      logger: context.logger,
      runTask: async (_name, action) => action()
    })
});

async function handleTranscription(
  payload: TranscribeChunkPayload,
  io: {
    logger: {
      info: (message: string, meta?: unknown) => Promise<void>;
      warn: (message: string, meta?: unknown) => Promise<void>;
      error: (message: string, meta?: unknown) => Promise<void>;
    };
    runTask: <T>(name: string, action: () => Promise<T>) => Promise<T>;
  }
): Promise<{ ok: boolean; text?: string }> {
  const { sessionId, chunkIndex, audioFilePath } = payload;

  await io.logger.info('Processando chunk', { sessionId, chunkIndex, audioFilePath });

  const processing = updateChunkStatus(sessionId, chunkIndex, 'PROCESSING');
  if (!processing) {
    await io.logger.warn('Chunk não encontrado no storage ao iniciar processamento', { sessionId, chunkIndex });
    return { ok: false };
  }

  try {
    const text = await io.runTask('transcribe', async () =>
      transcribeChunkWithModal({ sessionId, chunkIndex, audioFilePath })
    );

    updateChunkStatus(sessionId, chunkIndex, 'DONE', text);
    await io.logger.info('Chunk transcrito com sucesso', { sessionId, chunkIndex });
    return { ok: true, text };
  } catch (error) {
    await io.logger.error('Falha ao transcrever chunk', {
      sessionId,
      chunkIndex,
      error: error instanceof Error ? error.message : String(error)
    });
    updateChunkStatus(sessionId, chunkIndex, 'ERROR', undefined);
    throw error;
  }
}
