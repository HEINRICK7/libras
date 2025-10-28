import { createReducer } from '@reduxjs/toolkit';
import type { AudioState } from './types';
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

const initialState: AudioState = {
  status: 'idle',
  sources: [],
  transcription: undefined,
  error: undefined,
  isLoadingSources: false,
  preferredLanguage: 'auto'
};

export const audioReducer = createReducer(initialState, (builder) => {
  builder
    .addCase(requestAudioSources, (state) => {
      state.isLoadingSources = true;
      state.error = undefined;
    })
    .addCase(setAudioSources, (state, action) => {
      state.sources = action.payload;
      state.isLoadingSources = false;
    })
    .addCase(setAudioSourcesFailed, (state, action) => {
      state.isLoadingSources = false;
      state.error = action.payload;
    })
    .addCase(startTranscription, (state, action) => {
      state.status = 'capturing';
      state.activeSourceId = action.payload?.sourceId ?? state.activeSourceId;
      state.preferredLanguage = action.payload?.language ?? state.preferredLanguage;
      state.error = undefined;
    })
    .addCase(transcriptionStarted, (state) => {
      state.status = 'transcribing';
    })
    .addCase(transcriptionStopped, (state) => {
      state.status = 'ready';
    })
    .addCase(transcriptionFailed, (state, action) => {
      state.status = 'error';
      state.error = action.payload;
    })
    .addCase(transcriptionUpdated, (state, action) => {
      state.transcription = action.payload;
    });
});
