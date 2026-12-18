import { findOffset } from './sync.js';

self.onmessage = ({ data: [a, b] }) => {
  self.postMessage(findOffset(a, b));
};
