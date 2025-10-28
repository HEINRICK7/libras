import './environment.js';
import express, { type NextFunction, type Request, type Response } from 'express';
import audioChunkRouter from './routes/audioChunk.js';
import statusRouter from './routes/transcriptionStatus.js';

const app = express();

const bodyLimit = process.env.API_BODY_LIMIT ?? '25mb';
app.use(express.json({ limit: bodyLimit }));
app.use(express.urlencoded({ extended: true }));

app.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.use('/api', audioChunkRouter);
app.use('/api', statusRouter);

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const message = error instanceof Error ? error.message : 'Erro inesperado.';
  res.status(500).json({ error: message });
});

const port = Number.parseInt(process.env.PORT ?? '3333', 10);

app.listen(port, () => {
  console.log(`[backend] Servidor escutando na porta ${port}`);
});
