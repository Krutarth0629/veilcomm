import { RoomCore, type SocketHandle } from './room-core.js';

export interface Env {
  ROOMS: DurableObjectNamespace;
  ALLOWED_ORIGINS?: string;
  /** Optional shared group passcode secret (`wrangler secret put ACCESS_PASSCODE`). */
  ACCESS_PASSCODE?: string;
  /** Cloudflare Calls TURN Key ID secret (`wrangler secret put CF_TURN_KEY_ID`). */
  CF_TURN_KEY_ID?: string;
  /** Cloudflare Calls TURN API Token secret (`wrangler secret put CF_TURN_API_TOKEN`). */
  CF_TURN_API_TOKEN?: string;
  /** Ephemeral TURN credential TTL in seconds (default 3600). */
  TURN_TTL_SECONDS?: string;
}

const textEncoder = new TextEncoder();

/**
 * Constant-time string comparison to avoid timing side-channels when verifying
 * the optional `ACCESS_PASSCODE` secret.
 */
export function constantTimeEqualStr(a: string, b: string): boolean {
  const bytesA = textEncoder.encode(a);
  const bytesB = textEncoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

export function extractPasscodeFromRequest(request: Request, url: URL): string {
  const headerCode = request.headers.get('X-Veil-Passcode');
  if (headerCode) return headerCode;
  const auth = request.headers.get('Authorization');
  if (auth?.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return url.searchParams.get('passcode') ?? '';
}

export function isAuthorizedPasscode(
  expectedPasscode: string | undefined,
  providedPasscode: string,
): boolean {
  const expected = expectedPasscode?.trim() ?? '';
  if (!expected) return true; // Open when ACCESS_PASSCODE is unset (e.g. local dev)
  return constantTimeEqualStr(expected, providedPasscode);
}

export interface TurnMintResult {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Server-side short-lived Cloudflare Calls TURN credential minting.
 * Never exposes `CF_TURN_KEY_ID` or `CF_TURN_API_TOKEN` to clients.
 */
export async function mintCloudflareTurnCredentials(params: {
  turnKeyId?: string;
  turnApiToken?: string;
  ttlSeconds?: number;
  fetchImpl?: typeof fetch;
}): Promise<TurnMintResult> {
  const keyId = params.turnKeyId?.trim() ?? '';
  const apiToken = params.turnApiToken?.trim() ?? '';
  if (!keyId || !apiToken) {
    return {
      status: 503,
      body: {
        error: 'TURN credential minting is not configured on this signaling server',
        iceServers: [],
      },
    };
  }

  const rawTtl = Number.isFinite(params.ttlSeconds) ? Number(params.ttlSeconds) : 3600;
  const ttl = Math.max(60, Math.min(86400, Math.round(rawTtl)));
  const doFetch = params.fetchImpl ?? fetch;

  try {
    const resp = await doFetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl }),
      },
    );

    if (!resp.ok) {
      return {
        status: 502,
        body: {
          error: `Upstream TURN provider returned HTTP ${resp.status}`,
          iceServers: [],
        },
      };
    }

    const data = (await resp.json()) as {
      iceServers?: unknown;
    };
    const iceServers = Array.isArray(data.iceServers)
      ? data.iceServers
      : data.iceServers
        ? [data.iceServers]
        : [];

    return {
      status: 200,
      body: {
        iceServers,
        ttlSeconds: ttl,
        issuedAt: Date.now(),
      },
    };
  } catch {
    return {
      status: 502,
      body: {
        error: 'Failed to contact upstream TURN credential API',
        iceServers: [],
      },
    };
  }
}

function corsHeaders(origin: string | null, allowed: string): HeadersInit {
  const allowAll = allowed === '*';
  const allowOrigin = allowAll
    ? '*'
    : allowed
        .split(',')
        .map((s) => s.trim())
        .includes(origin ?? '')
      ? origin ?? ''
      : '';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Veil-Passcode',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  };
}

/**
 * Cloudflare Worker entrypoint.
 * - `/health` — zero-knowledge health metadata (no secrets exposed)
 * - `POST /api/turn-credentials` — short-lived Cloudflare Calls TURN minting
 * - `/ws/:roomId` — WebSocket upgrade to Durable Object (`VeilRoomDO`)
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const allowed = env.ALLOWED_ORIGINS ?? '*';
    const headers = corsHeaders(origin, allowed);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    if (url.pathname === '/health' || url.pathname === '/') {
      return new Response(
        JSON.stringify({
          service: 'veilcomm-signaling',
          status: 'ok',
          zeroKnowledge: true,
          storage: 'none',
          passcodeRequired: Boolean(env.ACCESS_PASSCODE?.trim()),
          turnMintingEnabled: Boolean(
            env.CF_TURN_KEY_ID?.trim() && env.CF_TURN_API_TOKEN?.trim(),
          ),
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json', ...headers },
        },
      );
    }

    if (url.pathname === '/api/turn-credentials') {
      if (request.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
          status: 405,
          headers: { 'Content-Type': 'application/json', ...headers },
        });
      }
      const provided = extractPasscodeFromRequest(request, url);
      if (!isAuthorizedPasscode(env.ACCESS_PASSCODE, provided)) {
        return new Response(
          JSON.stringify({ error: 'Invalid or missing access passcode' }),
          {
            status: 401,
            headers: { 'Content-Type': 'application/json', ...headers },
          },
        );
      }
      const ttlParsed = env.TURN_TTL_SECONDS ? Number(env.TURN_TTL_SECONDS) : 3600;
      const result = await mintCloudflareTurnCredentials({
        turnKeyId: env.CF_TURN_KEY_ID,
        turnApiToken: env.CF_TURN_API_TOKEN,
        ttlSeconds: ttlParsed,
      });
      return new Response(JSON.stringify(result.body), {
        status: result.status,
        headers: { 'Content-Type': 'application/json', ...headers },
      });
    }

    const match = url.pathname.match(/^\/ws(?:\/([^/]+))?$/);
    if (match) {
      const provided = extractPasscodeFromRequest(request, url);
      if (!isAuthorizedPasscode(env.ACCESS_PASSCODE, provided)) {
        return new Response(
          JSON.stringify({ error: 'Invalid or missing access passcode' }),
          {
            status: 401,
            headers: { 'Content-Type': 'application/json', ...headers },
          },
        );
      }
      const roomId = decodeURIComponent(
        match[1] ?? url.searchParams.get('room') ?? 'default',
      );
      const id = env.ROOMS.idFromName(roomId);
      const stub = env.ROOMS.get(id);
      return stub.fetch(request);
    }

    return new Response('Not Found', { status: 404, headers });
  },
};

export class VeilRoomDO implements DurableObject {
  private room: RoomCore | null = null;

  constructor(private readonly state: DurableObjectState) {}

  private ensureRoom(roomId: string): RoomCore {
    if (!this.room) {
      this.room = new RoomCore(roomId);
    }
    return this.room;
  }

  async fetch(request: Request): Promise<Response> {
    const upgradeHeader = request.headers.get('Upgrade');
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket Upgrade', { status: 426 });
    }

    const url = new URL(request.url);
    const match = url.pathname.match(/^\/ws(?:\/([^/]+))?$/);
    const roomId = decodeURIComponent(
      match?.[1] ?? url.searchParams.get('room') ?? 'default',
    );
    const room = this.ensureRoom(roomId);

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();

    const handle: SocketHandle = {
      send(data: string) {
        server.send(data);
      },
      close(code?: number, reason?: string) {
        server.close(code, reason);
      },
    };

    room.handleConnect(handle);

    server.addEventListener('message', (event) => {
      if (typeof event.data === 'string') {
        room.handleRawMessage(handle, event.data);
      }
    });
    server.addEventListener('close', () => {
      room.handleDisconnect(handle);
    });
    server.addEventListener('error', () => {
      room.handleDisconnect(handle);
    });

    void this.state;

    return new Response(null, { status: 101, webSocket: client });
  }
}
