import type { RootState } from '@store/rootReducer';

export const selectAudioState = (state: RootState) => state.audio;

export const selectAudioSources = (state: RootState) => selectAudioState(state).sources;

export const selectAudioStatus = (state: RootState) => selectAudioState(state).status;

export const selectCurrentTranscription = (state: RootState) =>
  selectAudioState(state).transcription?.text ?? '';

export const selectError = (state: RootState) => selectAudioState(state).error;

export const selectIsLoadingSources = (state: RootState) => selectAudioState(state).isLoadingSources;

export const selectPreferredLanguage = (state: RootState) => selectAudioState(state).preferredLanguage;
