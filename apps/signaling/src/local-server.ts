import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { RoomCore, type SocketHandle } from './room-core.js';

export interface LocalSignalingOptions {
  port?: number;
  host?: string;
  accessPasscode?: string;
  cfTurnKeyId?: string;
  cfTurnApiToken?: string;
  turnTtlSeconds?: number;
  fetchImpl?: typeof fetch;
}

export interface LocalSignalingInstance {
  port: number;
  url: string;
  close(): Promise<void>;
}

function constantTimeEqualStr(a: string, b: string): boolean {
  const bytesA = new TextEncoder().encode(a);
  const bytesB = new TextEncoder().encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

function isAuthorized(expected: string, provided: string): boolean {
  if (!expected) return true;
  return constantTimeEqualStr(expected, provided);
}

function extractPasscode(req: http.IncomingMessage, url: URL): string {
  const h = req.headers['x-veil-passcode'];
  if (typeof h === 'string' && h) return h;
  const auth = req.headers['authorization'];
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return url.searchParams.get('passcode') ?? '';
}

function writeJson(
  res: http.ServerResponse,
  status: number,
  body: Record<string, unknown>,
): void {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Veil-Passcode',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

/**
 * Starts the zero-knowledge local WebSocket signaling server for `npm run dev`
 * and automated integration tests. Mirrors Cloudflare Worker behavior including
 * optional `ACCESS_PASSCODE` gate and `POST /api/turn-credentials`.
 */
export function startLocalSignalingServer(
  portOrOptions: number | LocalSignalingOptions = Number(process.env.SIGNALING_PORT ?? 8787),
  hostArg = process.env.SIGNALING_HOST ?? '127.0.0.1',
): Promise<LocalSignalingInstance> {
  const opts: LocalSignalingOptions =
    typeof portOrOptions === 'number'
      ? { port: portOrOptions, host: hostArg }
      : portOrOptions;

  const port = opts.port ?? Number(process.env.SIGNALING_PORT ?? 8787);
  const host = opts.host ?? process.env.SIGNALING_HOST ?? '127.0.0.1';
  const accessPasscode = (opts.accessPasscode ?? process.env.ACCESS_PASSCODE ?? '').trim();
  const cfTurnKeyId = (opts.cfTurnKeyId ?? process.env.CF_TURN_KEY_ID ?? '').trim();
  const cfTurnApiToken = (opts.cfTurnApiToken ?? process.env.CF_TURN_API_TOKEN ?? '').trim();
  const turnTtlSeconds = opts.turnTtlSeconds ?? Number(process.env.TURN_TTL_SECONDS ?? 3600);
  const doFetch = opts.fetchImpl ?? fetch;

  const rooms = new Map<string, RoomCore>();

  function getRoom(roomId: string): RoomCore {
    let room = rooms.get(roomId);
    if (!room) {
      room = new RoomCore(roomId);
      rooms.set(roomId, room);
    }
    return room;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Veil-Passcode',
      });
      res.end();
      return;
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      writeJson(res, 200, {
        service: 'veilcomm-signaling-local',
        status: 'ok',
        zeroKnowledge: true,
        storage: 'none',
        activeRooms: rooms.size,
        passcodeRequired: Boolean(accessPasscode),
        turnMintingEnabled: Boolean(cfTurnKeyId && cfTurnApiToken),
      });
      return;
    }

    if (url.pathname === '/api/turn-credentials') {
      if (req.method !== 'POST') {
        writeJson(res, 405, { error: 'Method Not Allowed' });
        return;
      }
      const provided = extractPasscode(req, url);
      if (!isAuthorized(accessPasscode, provided)) {
        writeJson(res, 401, { error: 'Invalid or missing access passcode' });
        return;
      }
      if (!cfTurnKeyId || !cfTurnApiToken) {
        writeJson(res, 503, {
          error: 'TURN credential minting is not configured on this signaling server',
          iceServers: [],
        });
        return;
      }
      const ttl = Math.max(60, Math.min(86400, Math.round(turnTtlSeconds || 3600)));
      try {
        const resp = await doFetch(
          `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfTurnKeyId)}/credentials/generate-ice-servers`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cfTurnApiToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ttl }),
          },
        );
        if (!resp.ok) {
          writeJson(res, 502, {
            error: `Upstream TURN provider returned HTTP ${resp.status}`,
            iceServers: [],
          });
          return;
        }
        const data = (await resp.json()) as { iceServers?: unknown };
        const iceServers = Array.isArray(data.iceServers)
          ? data.iceServers
          : data.iceServers
            ? [data.iceServers]
            : [];
        writeJson(res, 200, { iceServers, ttlSeconds: ttl, issuedAt: Date.now() });
      } catch {
        writeJson(res, 502, {
          error: 'Failed to contact upstream TURN credential API',
          iceServers: [],
        });
      }
      return;
    }

    res.writeHead(404);
    res.end('Not Found');
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 1_048_576 });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? '127.0.0.1'}`);
    const match = url.pathname.match(/^\/ws(?:\/([^/]+))?$/);
    if (!match) {
      socket.destroy();
      return;
    }
    const provided = extractPasscode(request, url);
    if (!isAuthorized(accessPasscode, provided)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const roomId = decodeURIComponent(match[1] ?? url.searchParams.get('room') ?? 'default');
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, roomId);
    });
  });

  wss.on('connection', (ws: WebSocket, roomId: string) => {
    const room = getRoom(roomId);
    const handle: SocketHandle = {
      send(data: string) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(data);
        }
      },
      close(code?: number, reason?: string) {
        ws.close(code, reason);
      },
    };
    room.handleConnect(handle);

    ws.on('message', (data) => {
      room.handleRawMessage(handle, data.toString());
    });
    ws.on('close', () => {
      room.handleDisconnect(handle);
      if (room.getPeerCount() === 0) {
        rooms.delete(roomId);
      }
    });
    ws.on('error', () => {
      room.handleDisconnect(handle);
    });
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve({
        port: boundPort,
        url: `ws://${host}:${boundPort}`,
        close: () =>
          new Promise<void>((res) => {
            for (const client of wss.clients) {
              client.terminate();
            }
            wss.close(() => {
              server.close(() => res());
            });
          }),
      });
    });
  });
}

const isDirect =
  process.argv[1] &&
  (process.argv[1].endsWith('local-server.ts') ||
    process.argv[1].endsWith('local-server.js'));

if (isDirect) {
  startLocalSignalingServer()
    .then((inst) => {
      console.log(`[VeilComm Signaling] Zero-knowledge WS server ready at ${inst.url}/ws/:roomId`);
      const shutdown = () => {
        inst.close().then(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('[VeilComm Signaling] Failed to start:', err);
      process.exit(1);
    });
}
