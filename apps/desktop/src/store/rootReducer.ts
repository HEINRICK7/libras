import { combineReducers } from '@reduxjs/toolkit';
import { audioReducer } from '@modules/audio/reducer';

export const rootReducer = combineReducers({
  audio: audioReducer
});

export type RootState = ReturnType<typeof rootReducer>;
