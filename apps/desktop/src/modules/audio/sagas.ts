import { call, cancel, delay, fork, put, select, takeLatest } from 'redux-saga/effects';
import type { Task } from 'redux-saga';
import type { SagaIterator } from 'redux-saga';
import type { PayloadAction } from '@reduxjs/toolkit';
import type { AudioSourceOption, TranscriptionResult } from '@shared/index';
import type { StartTranscriptionPayload } from './types';
import {
  requestAudioSources,
  setAudioSources,
  setAudioSourcesFailed,
  startTranscription,
  stopTranscription,
  transcriptionFailed,
  transcriptionStarted,
  transcriptionStopped,
  transcriptionUpdated
} from './actions';
import { audioIpcService } from '@services/ipc';
import { audioCaptureService } from '@services/audioCapture';
import { selectAudioSources as selectAudioSourcesSelector, selectPreferredLanguage } from './selectors';

export function* fetchAudioSources(): SagaIterator {
  const maxAttempts = 5;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const sources = (yield call([audioCaptureService, audioCaptureService.enumerateDevices])) as Awaited<
        ReturnType<typeof audioCaptureService.enumerateDevices>
      >;
      yield put(setAudioSources(sources));
      return;
    } catch (error) {
      if (attempt === maxAttempts) {
        yield put(setAudioSourcesFailed((error as Error).message));
        return;
      }

      yield delay(200);
    }
  }
}

let streamTask: Task | undefined;

function* streamTranscriptions(): SagaIterator {
  let started = false;
  try {
    while (true) {
      const transcription: TranscriptionResult = (yield call([
        audioCaptureService,
        audioCaptureService.waitForNextTranscription
      ])) as TranscriptionResult;

      if (!started) {
        started = true;
        yield put(transcriptionStarted());
      }

      yield put(transcriptionUpdated(transcription));
    }
  } catch (error) {
    const message = (error as Error).message;
    const isNormalTermination =
      message === 'Nenhuma captura de áudio ativa.' ||
      message === 'Captura finalizada.' ||
      message === 'Saga cancellation' ||
      (error as Error).name === 'SagaCancellationException';

    if (!isNormalTermination) {
      yield put(transcriptionFailed(message));
    }
  }
}

export function* handleStartTranscription(action: PayloadAction<StartTranscriptionPayload | undefined>): SagaIterator {
  try {
    if (streamTask) {
      yield cancel(streamTask);
      streamTask = undefined;
    }

    const sources = (yield select(selectAudioSourcesSelector)) as AudioSourceOption[];

    if (!sources.length) {
      throw new Error('Nenhuma fonte de áudio disponível.');
    }

    const preferredLanguage = (yield select(selectPreferredLanguage)) as string;
    const selectedSource =
      (action.payload?.sourceId && sources.find((source) => source.id === action.payload?.sourceId)) ??
      sources.find((source) => source.isDefault) ??
      sources[0];

    if (!selectedSource) {
      throw new Error('Fonte de áudio selecionada não encontrada.');
    }

    yield call([audioCaptureService, audioCaptureService.start], {
      source: selectedSource,
      language: action.payload?.language ?? preferredLanguage
    });

    streamTask = (yield fork(streamTranscriptions)) as Task;
  } catch (error) {
    yield put(transcriptionFailed((error as Error).message));
  }
}

export function* handleStopTranscription(): SagaIterator {
  try {
    if (streamTask) {
      yield cancel(streamTask);
      streamTask = undefined;
    }
    yield call([audioCaptureService, audioCaptureService.stop]);
    yield put(transcriptionStopped());
  } catch (error) {
    yield put(transcriptionFailed((error as Error).message));
  }
}

export function* audioSaga(): SagaIterator {
  yield takeLatest(requestAudioSources.type, fetchAudioSources);
  yield takeLatest(startTranscription.type, handleStartTranscription);
  yield takeLatest(stopTranscription.type, handleStopTranscription);
}
