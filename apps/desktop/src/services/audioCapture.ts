import { audioIpcService } from './ipc';
import type { AudioChunkPayload, AudioSourceOption, TranscriptionRequestPayload, TranscriptionResult } from '@shared/index';
import type { SystemSourceDescriptor } from '@src/types/global';
import type { StartTranscriptionPayload } from '@modules/audio';

const FALLBACK_TRANSCRIPTION_TEXT = 'Nenhum áudio detectado ou transcrição vazia.';

export interface CaptureStartOptions {
  source?: AudioSourceOption;
  language?: string;
}

export class AudioCaptureService {
  private mediaStream?: MediaStream;
  private mediaRecorder?: MediaRecorder;
  private recordedChunks: BlobPart[] = [];
  private currentLanguage?: string;
  private currentMimeType?: string;
  private microphonePermissionRequested = false;
  private chunkResolvers: Array<{
    resolve: (result: TranscriptionResult) => void;
    reject: (reason?: unknown) => void;
  }> = [];
  private pendingResults: TranscriptionResult[] = [];
  private unsubscribeTranscriptionListener?: () => void;
  private chunkOrder: string[] = [];
  private chunkTexts = new Map<string, string>();
  private sessionStartedAt = 0;
  private lastEmittedText = '';
  private sessionChunkId?: string;
  private currentSessionId?: string;
  private nextChunkIndex = 0;
  private pendingChunkProcesses = new Set<Promise<void>>();
  private audioContext?: AudioContext;
  private analyser?: AnalyserNode;
  private analyserData?: Uint8Array;
  private levelAnimationFrame?: number;
  private levelListeners = new Set<(level: number) => void>();
  private sourceNode?: MediaStreamAudioSourceNode;
  private currentInputLevel = 0;
  private lastAudioActivityAt = 0;
  private hasPrimedStream = false;
  private wavConversionContext?: AudioContext;

  async enumerateDevices(): Promise<AudioSourceOption[]> {
    await this.ensureMicrophonePermissions();

    const [systemSources, mediaDevices] = await Promise.all([
      audioIpcService.listSystemSources(),
      navigator.mediaDevices.enumerateDevices()
    ]);

    const microphoneDevices = mediaDevices.filter((device) => device.kind === 'audioinput');

    const microphoneOptions: AudioSourceOption[] = microphoneDevices.map((device) => ({
      id: device.deviceId,
      label: device.label || 'Microfone não identificado',
      kind: 'microphone',
      isDefault: Boolean(device.deviceId === 'default')
    }));

    const systemOptions: AudioSourceOption[] = this.mapSystemSources(systemSources);

    return [...systemOptions, ...microphoneOptions];
  }

  async start(options?: CaptureStartOptions): Promise<void> {
    if (this.mediaRecorder) {
      throw new Error('Captura de áudio já está em andamento.');
    }

    const source = options?.source;

    const stream =
      source?.kind === 'system'
        ? await this.getSystemAudioStream(source.id)
        : await this.getMicrophoneStream(source?.id);

    this.mediaStream = stream;
    this.recordedChunks = [];
    this.currentLanguage = options?.language ?? 'auto';
    this.currentMimeType = this.resolveMimeType();
    this.sessionStartedAt = Date.now();
    this.chunkOrder = [];
    this.chunkTexts.clear();
    this.pendingResults = [];
    this.lastEmittedText = '';
    const sessionId = crypto.randomUUID();
    this.sessionChunkId = sessionId;
    this.currentSessionId = sessionId;
    this.nextChunkIndex = 0;
    this.pendingChunkProcesses.clear();
    this.currentInputLevel = 0;
    this.lastAudioActivityAt = Date.now();
    this.hasPrimedStream = false;

    this.unsubscribeTranscriptionListener?.();
    this.unsubscribeTranscriptionListener = await audioIpcService.onTranscriptionDelta((update) => {
      this.handleTranscriptionUpdate(update);
    });

    this.startLevelMonitoring(stream);

    this.mediaRecorder = new MediaRecorder(stream, {
      mimeType: this.currentMimeType
    });

    this.mediaRecorder.addEventListener('dataavailable', (event) => {
      if (event.data?.size) {
        const chunkProcess = this.processChunk(event.data);
        this.pendingChunkProcesses.add(chunkProcess);
        chunkProcess.catch((error) => {
          this.rejectAll(error);
        }).finally(() => {
          this.pendingChunkProcesses.delete(chunkProcess);
        });
      }
    });

    this.mediaRecorder.addEventListener('stop', async () => {
      try {
        await this.flushPendingChunks();
      } catch (error) {
        this.rejectAll(error);
      } finally {
        this.cleanup();
      }
    });

    this.mediaRecorder.addEventListener('error', (event) => {
      this.rejectAll(event.error ?? new Error('Erro desconhecido no MediaRecorder'));
      this.cleanup();
    });

    this.mediaRecorder.start(2000);
    await audioIpcService.startTranscription(this.buildStartPayload(options));
  }

  async stop(): Promise<void> {
    if (!this.mediaRecorder) {
      throw new Error('Nenhuma captura de áudio ativa.');
    }

    this.mediaRecorder.stop();
    await audioIpcService.stopTranscription();
  }

  async waitForNextTranscription(): Promise<TranscriptionResult> {
    if (this.pendingResults.length) {
      return Promise.resolve(this.pendingResults.shift() as TranscriptionResult);
    }

    if (!this.mediaRecorder) {
      throw new Error('Nenhuma captura de áudio ativa.');
    }

    return new Promise<TranscriptionResult>((resolve, reject) => {
      this.chunkResolvers.push({ resolve, reject });
    });
  }

  private async ensureMicrophonePermissions(): Promise<void> {
    if (this.microphonePermissionRequested) {
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Captura de áudio não suportada neste ambiente.');
    }

    try {
      const permissionStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      permissionStream.getTracks().forEach((track) => track.stop());
      this.microphonePermissionRequested = true;
    } catch (error) {
      throw new Error('Permissão de microfone negada ou indisponível.');
    }
  }

  private async prepareChunkForUpload(chunkBlob: Blob): Promise<void> {
    if (!chunkBlob.size) {
      return;
    }

    try {
      const wavBlob = await this.convertChunkToWav(chunkBlob);
      if (!wavBlob) {
        return;
      }

      const payload: AudioChunkPayload = {
        sessionId: this.ensureSessionId(),
        chunkIndex: this.nextChunkIndex,
        audioBlob: wavBlob
      };

      await audioIpcService.queueAudioChunk(payload);
      this.nextChunkIndex += 1;
    } catch (error) {
      if (process.env.NODE_ENV === 'development') {
        console.error('[audio] Falha ao preparar chunk para upload', error);
      }
    }
  }

  private async convertChunkToWav(chunkBlob: Blob): Promise<Blob | null> {
    if (typeof window === 'undefined') {
      return null;
    }

    const arrayBuffer = await chunkBlob.arrayBuffer();
    if (!arrayBuffer.byteLength) {
      return null;
    }

    const context = await this.getWavConversionContext();
    if (!context) {
      return null;
    }

    const audioBuffer = await context.decodeAudioData(arrayBuffer.slice(0));
    const wavBuffer = this.encodeAudioBufferToWav(audioBuffer);
    return new Blob([wavBuffer], { type: 'audio/wav' });
  }

  private async getWavConversionContext(): Promise<AudioContext | undefined> {
    if (typeof window === 'undefined') {
      return undefined;
    }

    const contextCtor = (window.AudioContext ??
      (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) as
      | typeof AudioContext
      | undefined;

    if (!contextCtor) {
      return undefined;
    }

    if (!this.wavConversionContext) {
      this.wavConversionContext = new contextCtor();
    }

    if (this.wavConversionContext.state === 'suspended') {
      try {
        await this.wavConversionContext.resume();
      } catch {
        // ignore resume error
      }
    }

    return this.wavConversionContext;
  }

  private encodeAudioBufferToWav(audioBuffer: AudioBuffer): ArrayBuffer {
    const numberOfChannels = audioBuffer.numberOfChannels;
    const sampleRate = audioBuffer.sampleRate;
    const bitDepth = 16;
    const bytesPerSample = bitDepth / 8;
    const blockAlign = numberOfChannels * bytesPerSample;
    const dataSize = audioBuffer.length * blockAlign;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    this.writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    this.writeString(view, 8, 'WAVE');
    this.writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numberOfChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitDepth, true);
    this.writeString(view, 36, 'data');
    view.setUint32(40, dataSize, true);

    const channelData: Float32Array[] = [];
    for (let channelIndex = 0; channelIndex < numberOfChannels; channelIndex += 1) {
      channelData.push(audioBuffer.getChannelData(channelIndex));
    }

    let offset = 44;
    for (let sampleIndex = 0; sampleIndex < audioBuffer.length; sampleIndex += 1) {
      for (let channelIndex = 0; channelIndex < numberOfChannels; channelIndex += 1) {
        let sample = channelData[channelIndex][sampleIndex];
        sample = Math.max(-1, Math.min(1, sample));
        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
        offset += bytesPerSample;
      }
    }

    return buffer;
  }

  private writeString(view: DataView, offset: number, text: string): void {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  }

  private ensureSessionId(): string {
    if (!this.currentSessionId) {
      this.currentSessionId = crypto.randomUUID();
    }
    return this.currentSessionId;
  }

  private async disposeWavConversionContext(): Promise<void> {
    if (!this.wavConversionContext) {
      return;
    }

    const context = this.wavConversionContext;
    this.wavConversionContext = undefined;
    try {
      await context.close();
    } catch {
      // ignore
    }
  }

  private mapSystemSources(sources: SystemSourceDescriptor[]): AudioSourceOption[] {
    if (!sources.length) {
      return [];
    }

    return sources.map((source, index) => ({
      id: source.id,
      label: source.name ? `Áudio interno (${source.name})` : `Áudio interno ${index + 1}`,
      kind: 'system',
      isDefault: index === 0
    }));
  }

  private async getSystemAudioStream(sourceId: string): Promise<MediaStream> {
    const constraints: MediaStreamConstraints = {
      audio: {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: sourceId
        }
      } as unknown as MediaTrackConstraints,
      video: {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: sourceId,
          maxWidth: 1,
          maxHeight: 1,
          maxFrameRate: 1
        }
      } as unknown as MediaTrackConstraints
    };

    const rawStream = await navigator.mediaDevices.getUserMedia(constraints);

    const audioTrack = rawStream.getAudioTracks()[0];
    if (!audioTrack) {
      rawStream.getTracks().forEach((track) => track.stop());
      throw new Error('Não foi possível obter o áudio interno da tela selecionada.');
    }

    const audioStream = new MediaStream([audioTrack]);
    rawStream.getVideoTracks().forEach((track) => track.stop());
    return audioStream;
  }

  private async getMicrophoneStream(deviceId?: string): Promise<MediaStream> {
    const constraints: MediaStreamConstraints = {
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {})
      }
    };

    return navigator.mediaDevices.getUserMedia(constraints);
  }

  private buildStartPayload(options?: CaptureStartOptions): StartTranscriptionPayload {
    return {
      sourceId: options?.source?.id,
      language: this.currentLanguage
    };
  }

  private resolveMimeType(): string {
    const candidates = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm'];
    for (const candidate of candidates) {
      if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(candidate)) {
        return candidate;
      }
    }
    return 'audio/webm';
  }

  private cleanup(): void {
    this.rejectAll(new Error('Captura finalizada.'));
    this.mediaRecorder = undefined;
    this.recordedChunks = [];
    this.mediaStream?.getTracks().forEach((track) => track.stop());
    this.mediaStream = undefined;
    this.currentLanguage = undefined;
    this.currentMimeType = undefined;
    this.pendingResults = [];
    this.chunkOrder = [];
    this.chunkTexts.clear();
    this.sessionStartedAt = 0;
    this.lastEmittedText = '';
    this.sessionChunkId = undefined;
    this.currentSessionId = undefined;
    this.nextChunkIndex = 0;
    this.pendingChunkProcesses.clear();
    this.currentInputLevel = 0;
    this.lastAudioActivityAt = 0;
    this.hasPrimedStream = false;
    void this.disposeWavConversionContext();
    this.unsubscribeTranscriptionListener?.();
    this.unsubscribeTranscriptionListener = undefined;
    this.stopLevelMonitoring();
  }

  private async processChunk(data: Blob): Promise<void> {
    const silenceWindowMs = 1500;
    const wentSilentRecently = Date.now() - this.lastAudioActivityAt > silenceWindowMs;
    const shouldSkipForSilence = this.hasPrimedStream && wentSilentRecently;
    if (shouldSkipForSilence) {
      if (process.env.NODE_ENV === 'development') {
        console.debug('[audio] Chunk ignorado por silêncio recente');
      }
      return;
    }

    this.recordedChunks.push(data);

    await this.prepareChunkForUpload(data);

    const aggregateBlob = new Blob(this.recordedChunks, { type: this.currentMimeType ?? 'audio/webm' });
    const buffer = await aggregateBlob.arrayBuffer();

    if (buffer.byteLength === 0) {
      console.warn('[audio] Gravação agregada vazia. Verifique permissões ou níveis de áudio da fonte selecionada.');
      return;
    }

    const chunkId = this.sessionChunkId ?? crypto.randomUUID();
    this.sessionChunkId = chunkId;

    if (!this.chunkOrder.includes(chunkId)) {
      this.chunkOrder.push(chunkId);
    }
    this.chunkTexts.set(chunkId, '');

    const payload: TranscriptionRequestPayload = {
      chunkId,
      buffer: new Uint8Array(buffer) as Uint8Array,
      mimeType: this.currentMimeType ?? 'audio/webm',
      language: this.currentLanguage
    };

    if (process.env.NODE_ENV === 'development') {
      console.debug('[audio] Chunk enviado', {
        chunkId,
        bytes: buffer.byteLength,
        mimeType: payload.mimeType,
        language: this.currentLanguage
      });
    }

    try {
      await audioIpcService.processBuffer(payload);
    } catch (error) {
      if (process.env.NODE_ENV === 'development') {
        console.error('[audio] Falha ao enviar chunk', error);
      }
      throw error;
    } finally {
      this.hasPrimedStream = true;
    }
  }

  private async flushPendingChunks(): Promise<void> {
    if (!this.pendingChunkProcesses.size) {
      return;
    }

    await Promise.allSettled(Array.from(this.pendingChunkProcesses));
    this.pendingChunkProcesses.clear();
  }

  private resolveNextChunk(result: TranscriptionResult): void {
    const listener = this.chunkResolvers.shift();
    if (listener) {
      listener.resolve(result);
      return;
    }

    this.pendingResults.push(result);
  }

  private rejectAll(error: unknown): void {
    while (this.chunkResolvers.length) {
      const listener = this.chunkResolvers.shift();
      listener?.reject(error);
    }
    this.pendingResults = [];
  }

  subscribeToLevels(listener: (level: number) => void): () => void {
    this.levelListeners.add(listener);
    listener(0);
    return () => {
      this.levelListeners.delete(listener);
    };
  }

  private startLevelMonitoring(stream: MediaStream): void {
    try {
      this.stopLevelMonitoring();
      if (typeof window === 'undefined' || typeof AudioContext === 'undefined') {
        this.notifyLevel(0);
        return;
      }

      this.audioContext = new AudioContext();
      this.sourceNode = this.audioContext.createMediaStreamSource(stream);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 1024;
      this.sourceNode.connect(this.analyser);
      this.analyserData = new Uint8Array(this.analyser.fftSize);
      if (this.audioContext.state === 'suspended') {
        void this.audioContext.resume().catch(() => undefined);
      }

      const update = () => {
        if (!this.analyser || !this.analyserData) {
          return;
        }

        this.analyser.getByteTimeDomainData(this.analyserData);
        let sumSquares = 0;
        for (let index = 0; index < this.analyserData.length; index += 1) {
          const centered = this.analyserData[index] - 128;
          sumSquares += centered * centered;
        }

        const rms = Math.sqrt(sumSquares / this.analyserData.length) / 128;
        const level = Number.isFinite(rms) ? Math.min(1, rms * 4) : 0;
        this.currentInputLevel = level;
        if (level > 0.05) {
          this.lastAudioActivityAt = Date.now();
        }
        this.notifyLevel(level);
        this.levelAnimationFrame = window.requestAnimationFrame(update);
      };

      update();
    } catch (error) {
      console.warn('Monitoramento de nível de áudio indisponível', error);
      this.notifyLevel(0);
    }
  }

  private stopLevelMonitoring(): void {
    if (typeof window !== 'undefined' && this.levelAnimationFrame) {
      window.cancelAnimationFrame(this.levelAnimationFrame);
      this.levelAnimationFrame = undefined;
    }

    if (this.analyser) {
      try {
        this.analyser.disconnect();
      } catch {
        // ignore
      }
    }

    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // ignore
      }
    }

    if (this.audioContext) {
      const context = this.audioContext;
      void context.close().catch(() => undefined);
    }

    this.audioContext = undefined;
    this.analyser = undefined;
    this.analyserData = undefined;
    this.sourceNode = undefined;
    this.currentInputLevel = 0;
    this.lastAudioActivityAt = 0;
    this.notifyLevel(0);
  }

  private notifyLevel(level: number): void {
    this.levelListeners.forEach((listener) => listener(level));
  }

  private handleTranscriptionUpdate(update: TranscriptionResult): void {
    const chunkId = update.chunkId ?? update.id;
    if (!chunkId) {
      return;
    }

    if (!this.chunkOrder.includes(chunkId)) {
      this.chunkOrder.push(chunkId);
    }

    const previousAggregatedText = this.composeAggregatedText();
    this.chunkTexts.set(chunkId, update.text);

    const aggregatedText = this.composeAggregatedText();
    const isFallbackText =
      update.text === FALLBACK_TRANSCRIPTION_TEXT || update.errorMessage === FALLBACK_TRANSCRIPTION_TEXT;
    let effectiveAggregatedText = aggregatedText;
    if (isFallbackText && previousAggregatedText.length > 0) {
      this.chunkTexts.set(chunkId, '');
      effectiveAggregatedText = previousAggregatedText;
    }
    const shouldEmit =
      update.status === 'error' ||
      update.isFinal ||
      effectiveAggregatedText !== this.lastEmittedText;

    if (!shouldEmit) {
      return;
    }

    this.lastEmittedText = effectiveAggregatedText;

    const aggregatedResult: TranscriptionResult = {
      ...update,
      chunkId,
      text: effectiveAggregatedText,
      startedAt: this.sessionStartedAt || update.startedAt,
      status: update.status,
      completedAt: update.isFinal ? update.completedAt ?? Date.now() : undefined
    };

    this.resolveNextChunk(aggregatedResult);
  }

  private composeAggregatedText(): string {
    const combined = this.chunkOrder
      .map((id) => this.chunkTexts.get(id)?.trim() ?? '')
      .filter((text) => text.length > 0)
      .join(' ');

    return combined.replace(/\s+/g, ' ').trim();
  }
}

export const audioCaptureService = new AudioCaptureService();
