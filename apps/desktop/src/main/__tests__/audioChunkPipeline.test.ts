import { Buffer } from 'node:buffer';
import { afterEach, describe, expect, it } from 'vitest';
import { clearPreparedAudioChunks, listPreparedAudioChunks, prepareAudioChunkRequest } from '../audioChunkPipeline';

describe('prepareAudioChunkRequest', () => {
  afterEach(() => {
    clearPreparedAudioChunks();
  });

  it('converte chunk serializado em payload pronto para HTTP', () => {
    const payload = {
      sessionId: 'session-1',
      chunkIndex: 5,
      mimeType: 'audio/wav',
      buffer: new Uint8Array([1, 2, 3, 4])
    };

    const prepared = prepareAudioChunkRequest(payload);

    expect(prepared.url).toBe('/api/audio-chunk');
    expect(prepared.method).toBe('POST');
    expect(prepared.headers['Content-Type']).toBe('audio/wav');
    expect(prepared.headers['Content-Length']).toBe('4');
    expect(prepared.headers['X-Session-Id']).toBe('session-1');
    expect(prepared.headers['X-Chunk-Index']).toBe('5');
    expect(prepared.body).toBeInstanceOf(Buffer);
    expect(prepared.body.byteLength).toBe(4);
    expect(prepared.metadata.byteLength).toBe(4);
    expect(prepared.metadata.sessionId).toBe('session-1');
    expect(prepared.metadata.chunkIndex).toBe(5);
    expect(listPreparedAudioChunks()).toHaveLength(1);
  });
});
