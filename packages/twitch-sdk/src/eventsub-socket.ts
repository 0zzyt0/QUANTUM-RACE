import WebSocket from 'ws';
import type { SocketFactory } from './eventsub-connection.js';
import { EVENTSUB_URL, reconnectUrl } from './eventsub.js';

/** Node/main process only. ws automatically replies to server Ping frames. */
export const openEventSubSocket: SocketFactory = (url, callbacks) => {
  if (url !== EVENTSUB_URL) reconnectUrl(url);
  const socket = new WebSocket(url, {
    maxPayload: 64 * 1024,
    perMessageDeflate: false,
    followRedirects: false,
    handshakeTimeout: 8000,
  });
  let closed = false;
  const fail = () => {
    if (closed) return;
    closed = true;
    socket.terminate();
    callbacks.closed();
  };
  socket.on('error', fail);
  socket.on('close', fail);
  socket.on('message', (raw, binary) => {
    if (closed) return;
    if (binary || !Buffer.isBuffer(raw)) {
      fail();
      return;
    }
    callbacks.message(raw.toString('utf8'));
  });
  return {
    close() {
      if (closed) return;
      closed = true;
      socket.terminate();
    },
  };
};
