import { all, fork } from 'redux-saga/effects';
import { audioSaga } from '@modules/audio';

export function* rootSaga(): Generator {
  yield all([fork(audioSaga)]);
}
