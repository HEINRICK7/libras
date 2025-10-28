import express, { type Request, type Response } from 'express';
import { findChunk } from '../storage.js';

const router = express.Router();

function parseChunkIndex(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number.parseInt(value, 10);
    if (Number.isInteger(parsed)) {
      return parsed;
    }
  }
  return null;
}

router.get('/transcription-status', (req: Request, res: Response) => {
  const sessionIdParam = typeof req.query.sessionId === 'string' ? req.query.sessionId.trim() : '';
  const chunkIndexValue = parseChunkIndex(req.query.chunkIndex);

  if (!sessionIdParam) {
    res.status(400).json({ error: 'sessionId obrigatório.' });
    return;
  }
  if (chunkIndexValue === null) {
    res.status(400).json({ error: 'chunkIndex inválido.' });
    return;
  }

  const chunk = findChunk(sessionIdParam, chunkIndexValue);
  if (!chunk) {
    res.status(404).json({ error: 'Chunk não encontrado.' });
    return;
  }

  res.json({
    sessionId: chunk.sessionId,
    chunkIndex: chunk.chunkIndex,
    status: chunk.status,
    text: chunk.status === 'DONE' ? chunk.transcriptText ?? '' : undefined
  });
});

export default router;
