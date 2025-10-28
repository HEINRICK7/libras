import { call, delay, put, select } from 'redux-saga/effects';
import { describe, expect, it, vi, afterEach } from 'vitest';
import type { AudioSourceOption, TranscriptionResult } from '@shared/index';
import { audioCaptureService } from '@services/audioCapture';
import { audioIpcService } from '@services/ipc';
import {
  fetchAudioSources,
  handleStartTranscription,
  handleStopTranscription
} from '../sagas';
import { selectAudioSources as selectAudioSourcesSelector, selectPreferredLanguage } from '../selectors';
import {
  setAudioSources,
  setAudioSourcesFailed,
  startTranscription,
  transcriptionFailed,
  transcriptionStarted,
  transcriptionStopped,
  transcriptionUpdated
} from '../actions';

describe('audio sagas', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fetchAudioSources -> sucesso', () => {
    const gen = fetchAudioSources();
    const mockSources: AudioSourceOption[] = [
      { id: 'system:1', label: 'Som do Sistema', kind: 'system' },
      { id: 'mic:1', label: 'Microfone', kind: 'microphone' }
    ];

    expect(gen.next().value).toEqual(call([audioCaptureService, audioCaptureService.enumerateDevices]));
    expect(gen.next(mockSources).value).toEqual(put(setAudioSources(mockSources)));
    expect(gen.next().done).toBe(true);
  });

  it('fetchAudioSources -> falha', () => {
    const gen = fetchAudioSources();
    const error = new Error('erro');

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect(gen.next().value).toEqual(call([audioCaptureService, audioCaptureService.enumerateDevices]));

      if (attempt < 5) {
        expect(gen.throw?.(error).value).toEqual(delay(200));
      } else {
        expect(gen.throw?.(error).value).toEqual(put(setAudioSourcesFailed(error.message)));
        expect(gen.next().done).toBe(true);
      }
    }
  });

  it('handleStartTranscription aciona serviço com fonte selecionada', () => {
    const action = startTranscription({ sourceId: 'mic:1' });
    const gen = handleStartTranscription(action);
    const mockSources: AudioSourceOption[] = [
      { id: 'system:1', label: 'Som do Sistema', kind: 'system', isDefault: true },
      { id: 'mic:1', label: 'Microfone USB', kind: 'microphone' }
    ];

    expect(gen.next().value).toEqual(select(selectAudioSourcesSelector));
    expect(gen.next(mockSources).value).toEqual(select(selectPreferredLanguage));
    expect(gen.next('pt').value).toEqual(
      call([audioCaptureService, audioCaptureService.start], {
        source: mockSources[1],
        language: 'pt'
      })
    );
    expect(gen.next().done).toBe(true);
  });

  it('handleStartTranscription -> falha', () => {
    const action = startTranscription({ sourceId: 'mic:1' });
    const gen = handleStartTranscription(action);
    const mockSources: AudioSourceOption[] = [
      { id: 'mic:1', label: 'Mic', kind: 'microphone' }
    ];
    const error = new Error('falhou');

    expect(gen.next().value).toEqual(select(selectAudioSourcesSelector));
    expect(gen.next(mockSources).value).toEqual(select(selectPreferredLanguage));
    expect(gen.next('pt').value).toEqual(
      call([audioCaptureService, audioCaptureService.start], {
        source: mockSources[0],
        language: 'pt'
      })
    );
    expect(gen.throw?.(error).value).toEqual(put(transcriptionFailed(error.message)));
    expect(gen.next().done).toBe(true);
  });

  it('handleStopTranscription -> fluxo completo', () => {
    const stopGen = handleStopTranscription();
    const audioBuffer = new ArrayBuffer(8);
    const captureResult = {
      buffer: audioBuffer,
      mimeType: 'audio/webm;codecs=opus',
      language: 'pt'
    };
    const transcription: TranscriptionResult = {
      id: '123',
      text: 'texto transcrito',
      startedAt: Date.now(),
      completedAt: Date.now(),
      status: 'ready'
    };

    expect(stopGen.next().value).toEqual(call([audioCaptureService, audioCaptureService.stop]));
    expect(stopGen.next(captureResult).value).toEqual(put(transcriptionStarted()));

    const expectedPayload = {
      buffer: new Uint8Array(audioBuffer),
      mimeType: captureResult.mimeType,
      language: captureResult.language
    };

    expect(stopGen.next().value).toEqual(call(audioIpcService.processBuffer, expectedPayload));
    expect(stopGen.next(transcription).value).toEqual(put(transcriptionUpdated(transcription)));
    expect(stopGen.next().value).toEqual(put(transcriptionStopped()));
    expect(stopGen.next().value).toEqual(call(audioIpcService.stopTranscription));
    expect(stopGen.next().done).toBe(true);
  });

  it('handleStopTranscription -> falha propaga erro e encerra', () => {
    const stopGen = handleStopTranscription();
    const error = new Error('falha na transcrição');

    expect(stopGen.next().value).toEqual(call([audioCaptureService, audioCaptureService.stop]));
    expect(stopGen.throw?.(error).value).toEqual(put(transcriptionFailed(error.message)));
    expect(stopGen.next().value).toEqual(call(audioIpcService.stopTranscription));
    expect(stopGen.next().done).toBe(true);
  });
});
