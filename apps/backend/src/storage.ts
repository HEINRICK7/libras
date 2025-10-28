import { randomUUID } from 'node:crypto';

export type ChunkLifecycleStatus = 'PENDING' | 'PROCESSING' | 'DONE' | 'ERROR';

export interface StoredChunk {
  id: string;
  sessionId: string;
  chunkIndex: number;
  audioFilePath: string;
  status: ChunkLifecycleStatus;
  transcriptText?: string;
  createdAt: number;
  updatedAt: number;
}

const chunks = new Map<string, StoredChunk>();

const cacheKey = (sessionId: string, chunkIndex: number): string => `${sessionId}:${chunkIndex}`;

export function saveChunkMetadata(params: {
  sessionId: string;
  chunkIndex: number;
  audioFilePath: string;
}): StoredChunk {
  const now = Date.now();
  const key = cacheKey(params.sessionId, params.chunkIndex);
  const value: StoredChunk = {
    id: randomUUID(),
    sessionId: params.sessionId,
    chunkIndex: params.chunkIndex,
    audioFilePath: params.audioFilePath,
    status: 'PENDING',
    createdAt: now,
    updatedAt: now
  };

  chunks.set(key, value);
  return value;
}

export function updateChunkStatus(
  sessionId: string,
  chunkIndex: number,
  status: ChunkLifecycleStatus,
  transcriptText?: string
): StoredChunk | undefined {
  const key = cacheKey(sessionId, chunkIndex);
  const existing = chunks.get(key);
  if (!existing) {
    return undefined;
  }

  const updated: StoredChunk = {
    ...existing,
    status,
    transcriptText,
    updatedAt: Date.now()
  };

  chunks.set(key, updated);
  return updated;
}

export function findChunk(sessionId: string, chunkIndex: number): StoredChunk | undefined {
  const key = cacheKey(sessionId, chunkIndex);
  return chunks.get(key);
}

export function listChunks(): StoredChunk[] {
  return Array.from(chunks.values());
}
