import { fileURLToPath } from 'node:url';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer } from 'ws';
import { createRoom, MAX_PLAYERS } from './gameLoop.js';

// const PORT = process.env.PORT || 3000;
// const PUBLIC_DIR = path.resolve('public');

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(SERVER_DIR, '../public');

const app = express();
app.use(express.static(PUBLIC_DIR));

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const room = createRoom({ maxPlayers: MAX_PLAYERS });

wss.on('connection', (ws, request) => {
  const requestUrl = new URL(request.url || '/', 'http://localhost');

  const playerName = requestUrl.searchParams.get('name') || '';

  const session = room.handleConnect(ws, wss, playerName);

  ws.on('message', (raw) => {
    let message;

    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (!message || typeof message !== 'object') return;

    switch (message.type) {
      case 'transform':
        room.handleClientTransform(session.clientId, message.data, wss);
        break;

      case 'checkpoint':
        room.handleClientCheckpoint(session.clientId, message.data, wss);
        break;

      case 'ping':
        if (ws.readyState === 1) {
          ws.send(JSON.stringify({ type: 'pong' }));
        }
        break;

      default:
        break;
    }
  });

  ws.on('close', () => {
    room.handleDisconnect(session.clientId, wss);
  });

  ws.on('error', () => {
    room.handleDisconnect(session.clientId, wss);
  });
});

// El servidor controla los contadores y los cambios de fase.
setInterval(() => {
  room.tick(wss);
}, 250);

// server.listen(PORT, () => {
//   console.log(`Autitos WebSocket server listo en http://localhost:${PORT}`);
// });

export function startServer(port = 3000, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    server.once('error', reject);

    server.listen(port, host, () => {
      server.removeListener('error', reject);

      console.log(`Servidor listo en http://${host}:${port}`);

      resolve({
        port,
        close: () =>
          new Promise((closeResolve, closeReject) => {
            wss.close();

            server.close((error) => {
              if (error) closeReject(error);
              else closeResolve();
            });
          }),
      });
    });
  });
}
