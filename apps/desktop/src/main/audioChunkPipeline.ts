import { Buffer } from 'node:buffer';
import type { SerializedAudioChunkPayload } from '@shared/index';

export interface PreparedAudioChunkRequest {
  url: string;
  method: 'POST';
  headers: Record<string, string>;
  body: Buffer;
  metadata: {
    sessionId: string;
    chunkIndex: number;
    byteLength: number;
    createdAt: number;
  };
}

const preparedQueue: PreparedAudioChunkRequest[] = [];

export function prepareAudioChunkRequest(payload: SerializedAudioChunkPayload): PreparedAudioChunkRequest {
  const body = Buffer.from(payload.buffer);

  const request: PreparedAudioChunkRequest = {
    url: '/api/audio-chunk',
    method: 'POST',
    headers: {
      'Content-Type': payload.mimeType || 'audio/wav',
      'Content-Length': body.byteLength.toString(),
      'X-Session-Id': payload.sessionId,
      'X-Chunk-Index': payload.chunkIndex.toString()
    },
    body,
    metadata: {
      sessionId: payload.sessionId,
      chunkIndex: payload.chunkIndex,
      byteLength: body.byteLength,
      createdAt: Date.now()
    }
  };

  preparedQueue.push(request);
  return request;
}

export function listPreparedAudioChunks(): PreparedAudioChunkRequest[] {
  return [...preparedQueue];
}

export function clearPreparedAudioChunks(): void {
  preparedQueue.length = 0;
}
