import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TranscriptionResult } from '@shared/index';

type TranscriptionProvider = 'local-whisper' | 'openai';

export interface TranscriptionEngineConfig {
  provider: TranscriptionProvider;
  whisperBinaryPath?: string;
  whisperModelPath?: string;
  defaultLanguage?: string;
  extraArgs?: string[];
  openAiApiKey?: string;
  openAiModel?: string;
  openAiBaseUrl?: string;
  openAiResponseFormat?: 'text' | 'json';
  openAiOrganization?: string;
}

export interface TranscriptionOptions {
  chunkId?: string;
  language?: string;
  mimeType?: string;
  onUpdate?: (update: TranscriptionResult) => void;
}

const DEFAULT_WHISPER_BINARY_PATH = join(homedir(), 'tools', 'whisper.cpp', 'bin', 'main');
const DEFAULT_WHISPER_MODEL_PATH = join(homedir(), 'tools', 'whisper.cpp', 'models', 'ggml-base.bin');
const DEFAULT_WHISPER_EXTRA_ARGS = ['--threads', '6'];
const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini-transcribe';
const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_OPENAI_RESPONSE_FORMAT: 'text' | 'json' = 'text';
const EMPTY_TRANSCRIPTION_MESSAGE = 'Nenhum áudio detectado ou transcrição vazia.';

const resolveExtraArgs = (value?: string): string[] => {
  const normalized = value?.trim();

  if (!normalized) {
    return [...DEFAULT_WHISPER_EXTRA_ARGS];
  }

  return normalized.split(/\s+/);
};

const resolveProvider = (): TranscriptionProvider => {
  const envProvider = process.env.TRANSCRIPTION_PROVIDER?.toLowerCase();
  if (envProvider === 'openai' || envProvider === 'local-whisper') {
    return envProvider;
  }

  if (process.env.OPENAI_API_KEY?.trim()) {
    return 'openai';
  }

  if (process.env.OPENAI_API_KEY) {
    return 'openai';
  }

  return 'local-whisper';
};

const config: TranscriptionEngineConfig = {
  provider: resolveProvider(),
  whisperBinaryPath: process.env.WHISPER_CLI_PATH ?? DEFAULT_WHISPER_BINARY_PATH,
  whisperModelPath: process.env.WHISPER_MODEL_PATH ?? DEFAULT_WHISPER_MODEL_PATH,
  defaultLanguage: process.env.WHISPER_DEFAULT_LANG ?? 'auto',
  extraArgs: resolveExtraArgs(process.env.WHISPER_EXTRA_ARGS),
  openAiApiKey: process.env.OPENAI_API_KEY?.trim(),
  openAiModel: process.env.OPENAI_TRANSCRIPTION_MODEL ?? DEFAULT_OPENAI_MODEL,
  openAiBaseUrl: process.env.OPENAI_BASE_URL ?? DEFAULT_OPENAI_BASE_URL,
  openAiResponseFormat: (process.env.OPENAI_TRANSCRIPTION_FORMAT as 'text' | 'json') ?? DEFAULT_OPENAI_RESPONSE_FORMAT,
  openAiOrganization: process.env.OPENAI_ORG?.trim()
};

export const configureTranscriptionEngine = (override: Partial<TranscriptionEngineConfig>): void => {
  Object.assign(config, override);
};

const FALLBACK_MESSAGE =
  'Transcrição indisponível. Configure OPENAI_API_KEY para usar a API do GPT ou ajuste WHISPER_CLI_PATH/WHISPER_MODEL_PATH para o whisper.cpp.';

export const isTranscriptionConfigured = (): boolean => {
  if (config.provider === 'openai') {
    return Boolean(config.openAiApiKey);
  }

  return Boolean(config.whisperBinaryPath && config.whisperModelPath);
};

export async function transcribeAudio(buffer: Buffer, options: TranscriptionOptions = {}): Promise<TranscriptionResult> {
  const language = options.language ?? config.defaultLanguage ?? 'auto';
  const chunkId = options.chunkId ?? randomUUID();

  if (!isTranscriptionConfigured()) {
    const now = Date.now();
    const fallback: TranscriptionResult = {
      id: chunkId,
      chunkId,
      text: FALLBACK_MESSAGE,
      startedAt: now,
      completedAt: now,
      status: 'error',
      errorMessage: FALLBACK_MESSAGE,
      isFinal: true
    };
    options.onUpdate?.(fallback);
    return fallback;
  }

  if (config.provider === 'openai') {
    return transcribeWithOpenAi(buffer, {
      chunkId,
      language,
      mimeType: options.mimeType ?? 'audio/webm',
      onUpdate: options.onUpdate
    });
  }

  const result = await transcribeWithLocalWhisper(buffer, chunkId, language);
  options.onUpdate?.(result);
  return result;
}

async function transcribeWithLocalWhisper(buffer: Buffer, chunkId: string, language: string): Promise<TranscriptionResult> {
  ensureLocalWhisperConfig();

  const startedAt = Date.now();
  const tmpBaseName = join(tmpdir(), `whisper-${chunkId}`);
  const inputPath = `${tmpBaseName}.webm`;
  const outputPath = `${tmpBaseName}.txt`;

  await fs.writeFile(inputPath, buffer);

  const args = [
    '-m',
    config.whisperModelPath as string,
    '-f',
    inputPath,
    '-otxt',
    '-of',
    tmpBaseName,
    '-l',
    language
  ];

  if (config.extraArgs?.length) {
    args.push(...config.extraArgs);
  }

  await runCommand(config.whisperBinaryPath as string, args);

  const text = (await fs.readFile(outputPath, 'utf-8')).trim();

  await Promise.allSettled([fs.unlink(inputPath), fs.unlink(outputPath)]);

  return {
    id: chunkId,
    chunkId,
    text,
    startedAt,
    completedAt: Date.now(),
    status: 'ready',
    isFinal: true
  };
}

interface OpenAiTranscriptionOptions {
  chunkId: string;
  language: string;
  mimeType: string;
  onUpdate?: (update: TranscriptionResult) => void;
}

async function transcribeWithOpenAi(buffer: Buffer, options: OpenAiTranscriptionOptions): Promise<TranscriptionResult> {
  ensureOpenAiConfigured();

  const startedAt = Date.now();
  const { chunkId, language, mimeType, onUpdate } = options;
  const requestedLanguage = language && language !== 'auto' ? language : undefined;
  const extension = guessExtensionFromMime(mimeType);
  const filename = `${chunkId}.${extension}`;
  const model = config.openAiModel ?? DEFAULT_OPENAI_MODEL;
  const responseFormat = config.openAiResponseFormat ?? DEFAULT_OPENAI_RESPONSE_FORMAT;
  const endpointBase = (config.openAiBaseUrl ?? DEFAULT_OPENAI_BASE_URL).replace(/\/$/, '');
  const endpoint = `${endpointBase}/audio/transcriptions`;

  const form = new FormData();
  const fileContents = (buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)) as Uint8Array;
  form.append('model', model);
  const bodyMimeType = requestedLanguage ? mimeType : adjustMimeForAutoDetect(mimeType);
  form.append('file', new Blob([fileContents], { type: bodyMimeType }), filename);
  form.append('response_format', responseFormat);
  form.append('stream', 'true');
  if (requestedLanguage) {
    form.append('language', requestedLanguage);
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.openAiApiKey as string}`
  };

  if (config.openAiOrganization) {
    headers['OpenAI-Organization'] = config.openAiOrganization;
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: form
  });

  if (!response.ok) {
    const errorBody = await safeReadBody(response);
    throw new Error(
      `Falha na transcrição via OpenAI (${response.status} ${response.statusText}). Detalhes: ${errorBody || EMPTY_TRANSCRIPTION_MESSAGE}`
    );
  }

  if (!response.body) {
    throw new Error('Resposta de streaming da OpenAI sem corpo. Não foi possível iniciar a transcrição.');
  }

  const contentType = response.headers.get('content-type') ?? '';
  let aggregatedText = '';
  let finalResult: TranscriptionResult | undefined;

  const emitUpdate = (text: string, isFinal: boolean): TranscriptionResult => {
    const update: TranscriptionResult = {
      id: chunkId,
      chunkId,
      text,
      startedAt,
      completedAt: isFinal ? Date.now() : undefined,
      status: isFinal ? 'ready' : 'transcribing',
      isFinal
    };
    onUpdate?.(update);
    if (isFinal) {
      finalResult = update;
    }
    return update;
  };

  const isDev = process.env.NODE_ENV === 'development';

  if (contentType.includes('text/event-stream')) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffered = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }

        buffered += decoder.decode(value, { stream: true });

        let separatorIndex = buffered.indexOf('\n\n');
        while (separatorIndex !== -1) {
          const rawEvent = buffered.slice(0, separatorIndex).trim();
          buffered = buffered.slice(separatorIndex + 2);

          if (rawEvent) {
            const { event, data } = parseSseEvent(rawEvent);
            if (isDev) {
              console.debug('[transcription][sse]', event ?? '(no-event)', data?.slice(0, 120) ?? '(no-data)');
            }
            handleOpenAiStreamEvent(event, data, {
              onDelta: (deltaText) => {
                if (deltaText) {
                  aggregatedText += deltaText;
                  emitUpdate(aggregatedText, false);
                }
              },
              onFinal: (text) => {
                if (text) {
                  aggregatedText = text;
                }
                emitUpdate(aggregatedText, true);
              }
            });
          }

          separatorIndex = buffered.indexOf('\n\n');
        }
      }

      buffered += decoder.decode();

      if (buffered.trim()) {
        const { event, data } = parseSseEvent(buffered.trim());
        if (isDev) {
          console.debug('[transcription][sse-tail]', event ?? '(no-event)', data?.slice(0, 120) ?? '(no-data)');
        }
        handleOpenAiStreamEvent(event, data, {
          onDelta: (deltaText) => {
            if (deltaText) {
              aggregatedText += deltaText;
              emitUpdate(aggregatedText, false);
            }
          },
          onFinal: (text) => {
            if (text) {
              aggregatedText = text;
            }
            emitUpdate(aggregatedText, true);
          }
        });
      }
    } finally {
      reader.releaseLock();
    }
  } else {
    aggregatedText = (await safeReadBody(response)).trim();
    if (isDev) {
      console.debug('[transcription][non-stream] body', aggregatedText.slice(0, 200));
    }
    emitUpdate(aggregatedText, true);
  }

  if (!finalResult) {
    if (!aggregatedText) {
      aggregatedText = EMPTY_TRANSCRIPTION_MESSAGE;
    }
    emitUpdate(aggregatedText, true);
  }

  if (isDev) {
    console.debug('[transcription][final]', {
      chunkId,
      textPreview: aggregatedText.slice(0, 200),
      length: aggregatedText.length
    });
    if (aggregatedText === EMPTY_TRANSCRIPTION_MESSAGE) {
      console.warn('[transcription] GPT devolveu texto vazio; mantendo mensagem padrão.');
    }
  }

  return finalResult as TranscriptionResult;
}

function handleOpenAiStreamEvent(
  event: string | undefined,
  rawData: string | undefined,
  handlers: { onDelta: (delta: string) => void; onFinal: (text?: string) => void }
): void {
  if (!rawData) {
    return;
  }

  if (rawData === '[DONE]') {
    handlers.onFinal();
    return;
  }

  const payloads = parseEventPayloads(rawData);

  for (const payload of payloads) {
    if (!payload) {
      continue;
    }

    const payloadType = typeof payload === 'object' && payload && 'type' in (payload as Record<string, unknown>)
      ? String((payload as Record<string, unknown>).type)
      : undefined;
    const effectiveEvent = event ?? payloadType;

    if (effectiveEvent === 'error') {
      const message = extractErrorMessage(typeof payload === 'string' ? payload : JSON.stringify(payload));
      throw new Error(`OpenAI retornou um erro na transmissão: ${message}`);
    }

    if (effectiveEvent?.endsWith('.delta')) {
      const deltaText = extractTextFromPayload(payload);
      if (deltaText) {
        handlers.onDelta(deltaText);
      }
      continue;
    }

    if (
      effectiveEvent?.endsWith('.done') ||
      effectiveEvent === 'response.completed' ||
      effectiveEvent === 'transcript.done'
    ) {
      const finalText = extractTextFromPayload(payload);
      handlers.onFinal(finalText);
      continue;
    }

    if (effectiveEvent?.includes('.segment')) {
      const text = extractTextFromPayload(payload);
      if (text) {
        handlers.onDelta(text);
      }
      continue;
    }

    if (!effectiveEvent && typeof payload === 'string') {
      handlers.onDelta(payload);
      continue;
    }

    const extracted = extractTextFromPayload(payload);
    if (extracted) {
      handlers.onDelta(extracted);
    }
  }
}

function extractErrorMessage(rawData: string): string {
  const payload = parseJsonSafely(rawData);
  if (typeof payload === 'string') {
    return payload;
  }
  if (payload && typeof payload === 'object') {
    const payloadRecord = payload as Record<string, unknown>;
    const errorField = payloadRecord.error as Record<string, unknown> | undefined;
    if (errorField) {
      const message = typeof errorField.message === 'string' ? errorField.message : undefined;
      return message ?? JSON.stringify(errorField);
    }
    const messageField = payloadRecord.message;
    if (typeof messageField === 'string') {
      return messageField;
    }
  }
  return rawData;
}

function extractTextFromPayload(payload: unknown): string {
  if (!payload) {
    return '';
  }

  if (typeof payload === 'string') {
    return payload;
  }

  if (Array.isArray(payload)) {
    return payload
      .map((item) => extractTextFromPayload(item))
      .filter((item) => item.length > 0)
      .join('');
  }

  if (typeof payload === 'object') {
    const record = payload as Record<string, unknown>;

    const directTextKeys = ['text', 'delta', 'transcript', 'content'];
    for (const key of directTextKeys) {
      const value = record[key];
      if (typeof value === 'string') {
        return value;
      }
    }

    if ('segments' in record && Array.isArray(record.segments)) {
      return record.segments
        .map((segment) => extractTextFromPayload(segment))
        .filter((segment) => segment.length > 0)
        .join('');
    }

    if ('choices' in record && Array.isArray(record.choices)) {
      return record.choices
        .map((choice) => extractTextFromPayload(choice))
        .filter((choiceText) => choiceText.length > 0)
        .join('');
    }

    const nestedStrings: string[] = [];
    for (const value of Object.values(record)) {
      const extracted = extractTextFromPayload(value);
      if (extracted) {
        nestedStrings.push(extracted);
      }
    }

    return nestedStrings.join('');
  }

  return '';
}

function parseJsonSafely(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function parseSseEvent(rawEvent: string): { event?: string; data?: string } {
  const lines = rawEvent.split('\n');
  let eventName: string | undefined;
  const dataLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }

    if (trimmed.startsWith('event:')) {
      eventName = trimmed.slice(6).trim();
    } else if (trimmed.startsWith('data:')) {
      dataLines.push(trimmed.slice(5).trim());
    }
  }

  return {
    event: eventName,
    data: dataLines.length ? dataLines.join('\n') : undefined
  };
}

function parseEventPayloads(rawData: string): unknown[] {
  const trimmed = rawData.trim();
  if (!trimmed) {
    return [];
  }

  const single = parseJsonSafely(trimmed);
  if (single !== trimmed) {
    if (Array.isArray(single)) {
      return single;
    }
    return [single];
  }

  const lines = trimmed.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
  const payloads: unknown[] = [];

  let buffer = '';
  for (const line of lines) {
    if (line === '{' || line === '[') {
      buffer = line;
      continue;
    }

    buffer = buffer ? `${buffer}\n${line}` : line;

    if (line.endsWith('}') || line.endsWith(']')) {
      const parsed = parseJsonSafely(buffer);
      payloads.push(parsed === buffer ? buffer : parsed);
      buffer = '';
    }
  }

  if (buffer) {
    const parsed = parseJsonSafely(buffer);
    payloads.push(parsed === buffer ? buffer : parsed);
  }

  if (!payloads.length) {
    payloads.push(trimmed);
  }

  return payloads;
}

function guessExtensionFromMime(mimeType: string): string {
  if (mimeType.includes('webm')) {
    return 'webm';
  }
  if (mimeType.includes('ogg')) {
    return 'ogg';
  }
  if (mimeType.includes('wav')) {
    return 'wav';
  }
  if (mimeType.includes('mpeg') || mimeType.includes('mp3')) {
    return 'mp3';
  }
  if (mimeType.includes('mp4')) {
    return 'mp4';
  }
  return 'audio';
}

function adjustMimeForAutoDetect(mimeType: string): string {
  if (mimeType.includes('ogg') && mimeType.includes('opus')) {
    return 'audio/ogg';
  }
  if (mimeType.includes('webm') && mimeType.includes('opus')) {
    return 'audio/webm';
  }
  return mimeType;
}

function ensureLocalWhisperConfig(): void {
  if (!config.whisperBinaryPath) {
    throw new Error('Configure a variável WHISPER_CLI_PATH apontando para o executável do whisper.cpp.');
  }

  if (!config.whisperModelPath) {
    throw new Error('Configure a variável WHISPER_MODEL_PATH com o caminho absoluto do modelo Whisper.');
  }
}

function ensureOpenAiConfigured(): void {
  if (!config.openAiApiKey) {
    throw new Error('Configure a variável OPENAI_API_KEY para usar a transcrição via API da OpenAI.');
  }
}

async function runCommand(command: string, args: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit' });

    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Whisper finalizou com código ${code}`));
      }
    });
  });
}

async function safeReadBody(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch (error) {
    return `Falha ao ler corpo da resposta: ${(error as Error).message}`;
  }
}
