import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from 'node:util';

Object.assign(global, {
  TextEncoder: global.TextEncoder ?? NodeTextEncoder,
  TextDecoder: global.TextDecoder ?? NodeTextDecoder
});
