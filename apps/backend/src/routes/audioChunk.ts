import { mkdirSync, promises as fs } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { findChunk, saveChunkMetadata, updateChunkStatus } from '../storage.js';
import { isTriggerConfigured, triggerClient } from '../trigger/index.js';

const router = express.Router();

const uploadDir = join(tmpdir(), 'libras-audio-chunks');
try {
  mkdirSync(uploadDir, { recursive: true });
} catch {
  // ignore bootstrap errors
}

const upload = multer({ dest: uploadDir });

async function ensureUploadDir(): Promise<void> {
  await mkdir(uploadDir, { recursive: true });
}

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

async function persistBase64Audio(base64Value: string): Promise<string> {
  const sanitized = base64Value.trim();
  const matches = sanitized.match(/^data:[^;,]+;base64,(?<payload>.+)$/);
  const payload = matches?.groups?.payload ?? sanitized;
  const buffer = Buffer.from(payload, 'base64');
  if (!buffer.byteLength) {
    throw new Error('Audio base64 inválido.');
  }

  await ensureUploadDir();
  const filePath = join(uploadDir, `chunk-${Date.now()}-${Math.random().toString(16).slice(2)}.wav`);
  await writeFile(filePath, buffer);
  return filePath;
}

router.post('/audio-chunk', upload.single('audio'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    await ensureUploadDir();

    const sessionId = typeof req.body.sessionId === 'string' ? req.body.sessionId.trim() : '';
    const chunkIndexValue = parseChunkIndex(req.body.chunkIndex);
    if (!sessionId) {
      res.status(400).json({ error: 'sessionId obrigatório.' });
      return;
    }
    if (chunkIndexValue === null) {
      res.status(400).json({ error: 'chunkIndex inválido.' });
      return;
    }

    let filePath: string | undefined;
    if (req.file) {
      filePath = req.file.path;
    } else if (typeof req.body.audioBase64 === 'string') {
      filePath = await persistBase64Audio(req.body.audioBase64);
    } else {
      res.status(400).json({ error: 'Nenhum chunk de áudio fornecido.' });
      return;
    }

    const existing = findChunk(sessionId, chunkIndexValue);
    if (existing) {
      if (filePath && (!req.file || req.file.path !== existing.audioFilePath)) {
        await fs.unlink(filePath).catch(() => undefined);
      }
      res.status(409).json({ error: 'Chunk já recebido.' });
      return;
    }

    const stored = saveChunkMetadata({
      sessionId,
      chunkIndex: chunkIndexValue,
      audioFilePath: filePath as string
    });

    if (isTriggerConfigured) {
      try {
        await triggerClient.sendEvent({
          id: stored.id,
          name: 'audio.chunk.received',
          payload: {
            sessionId: stored.sessionId,
            chunkIndex: stored.chunkIndex,
            audioFilePath: stored.audioFilePath
          }
        });
      } catch (error) {
        await fs.unlink(stored.audioFilePath).catch(() => undefined);
        updateChunkStatus(sessionId, chunkIndexValue, 'ERROR');
        next(error);
        return;
      }
    } else {
      console.warn('[trigger] Chunk recebido mas Trigger.dev não está configurado. Status permanece em PENDING.');
    }

    res.status(202).json({
      ok: true,
      chunk: {
        sessionId: stored.sessionId,
        chunkIndex: stored.chunkIndex,
        status: stored.status,
        audioFilePath: stored.audioFilePath
      }
    });
  } catch (error) {
    next(error);
  }
});

export default router;
