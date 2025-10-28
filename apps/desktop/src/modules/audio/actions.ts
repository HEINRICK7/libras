import { createAction } from '@reduxjs/toolkit';
import type { AudioSourceOption, TranscriptionResult } from '@shared/index';
import type { StartTranscriptionPayload } from './types';

export const requestAudioSources = createAction('audio/requestAudioSources');
export const setAudioSources = createAction<AudioSourceOption[]>('audio/setAudioSources');
export const setAudioSourcesFailed = createAction<string>('audio/setAudioSourcesFailed');

export const startTranscription = createAction<StartTranscriptionPayload | undefined>('audio/startTranscription');
export const stopTranscription = createAction('audio/stopTranscription');

export const transcriptionStarted = createAction('audio/transcriptionStarted');
export const transcriptionStopped = createAction('audio/transcriptionStopped');
export const transcriptionFailed = createAction<string>('audio/transcriptionFailed');
export const transcriptionUpdated = createAction<TranscriptionResult>('audio/transcriptionUpdated');
