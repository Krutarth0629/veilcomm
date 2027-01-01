import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  startLocalSignalingServer,
  type LocalSignalingInstance,
} from '../src/local-server.js';
import {
  constantTimeEqualStr,
  isAuthorizedPasscode,
  mintCloudflareTurnCredentials,
} from '../src/worker.js';
import type {
  ClientToServerMessage,
  ServerToClientMessage,
} from '../src/protocol.js';

interface TestClient {
  ws: WebSocket;
  send(msg: ClientToServerMessage): void;
  waitFor<T extends ServerToClientMessage['type']>(
    type: T,
    predicate?: (m: Extract<ServerToClientMessage, { type: T }>) => boolean,
  ): Promise<Extract<ServerToClientMessage, { type: T }>>;
  close(): void;
}

function connectClient(url: string): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const queue: ServerToClientMessage[] = [];
    const waiters: Array<{
      check: (m: ServerToClientMessage) => boolean;
      resolve: (m: ServerToClientMessage) => void;
    }> = [];

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ServerToClientMessage;
      const idx = waiters.findIndex((w) => w.check(msg));
      if (idx >= 0) {
        const w = waiters.splice(idx, 1)[0]!;
        w.resolve(msg);
      } else {
        queue.push(msg);
      }
    });

    ws.on('open', () => {
      resolve({
        ws,
        send(msg) {
          ws.send(JSON.stringify(msg));
        },
        waitFor(type, predicate) {
          const check = (m: ServerToClientMessage) =>
            m.type === type &&
            (!predicate ||
              predicate(m as Extract<ServerToClientMessage, { type: typeof type }>));
          const qIdx = queue.findIndex(check);
          if (qIdx >= 0) {
            return Promise.resolve(
              queue.splice(qIdx, 1)[0] as Extract<
                ServerToClientMessage,
                { type: typeof type }
              >,
            );
          }
          return new Promise((res, rej) => {
            const timer = setTimeout(
              () => rej(new Error(`Timed out waiting for ${type}`)),
              5000,
            );
            waiters.push({
              check,
              resolve: (m) => {
                clearTimeout(timer);
                res(m as Extract<ServerToClientMessage, { type: typeof type }>);
              },
            });
          });
        },
        close() {
          ws.close();
        },
      });
    });
    ws.on('error', reject);
  });
}

describe('@veilcomm/signaling integration', () => {
  let server: LocalSignalingInstance;

  beforeAll(async () => {
    server = await startLocalSignalingServer(0, '127.0.0.1');
  });

  afterAll(async () => {
    await server.close();
  });

  it('handles presence, persistent VC join/state/leave, direct ringing, and opaque E2EE/SDP relay', async () => {
    const alice = await connectClient(`${server.url}/ws/test-room`);
    const bob = await connectClient(`${server.url}/ws/test-room`);

    alice.send({
      type: 'hello',
      roomId: 'test-room',
      peer: {
        peerId: 'alice-id',
        displayName: 'Alice',
        deviceId: 'dev-a',
        signPublicKey: 'pk-a',
        dhPublicKey: 'dh-a',
        createdAt: 1,
      },
    });
    const aliceWelcome = await alice.waitFor('welcome');
    expect(aliceWelcome.voiceChannels.map((c) => c.id)).toEqual([
      'vc-hangout',
      'vc-gaming',
      'vc-study',
    ]);

    bob.send({
      type: 'hello',
      roomId: 'test-room',
      peer: {
        peerId: 'bob-id',
        displayName: 'Bob',
        deviceId: 'dev-b',
        signPublicKey: 'pk-b',
        dhPublicKey: 'dh-b',
        createdAt: 2,
      },
    });
    const bobWelcome = await bob.waitFor('welcome');
    expect(bobWelcome.peers.length).toBe(2);
    const aliceSawBob = await alice.waitFor('peer:joined');
    expect(aliceSawBob.peer.peerId).toBe('bob-id');

    alice.send({ type: 'vc:create', name: 'Late Night!' });
    const createdList = await bob.waitFor('vc:list', (m) =>
      m.voiceChannels.some((c) => c.name === 'late-night'),
    );
    expect(createdList.voiceChannels.length).toBe(4);

    alice.send({ type: 'vc:join', channelId: 'vc-hangout' });
    const joinedList = await bob.waitFor('vc:list', (m) =>
      (m.voiceChannels.find((c) => c.id === 'vc-hangout')?.members.length ?? 0) === 1,
    );
    expect(
      joinedList.voiceChannels.find((c) => c.id === 'vc-hangout')?.members[0]
        ?.peerId,
    ).toBe('alice-id');

    alice.send({
      type: 'vc:state',
      channelId: 'vc-hangout',
      muted: true,
      deafened: false,
      videoOn: true,
      screenSharing: false,
    });
    const stateList = await bob.waitFor('vc:list', (m) =>
      Boolean(
        m.voiceChannels.find((c) => c.id === 'vc-hangout')?.members[0]?.muted,
      ),
    );
    expect(
      stateList.voiceChannels.find((c) => c.id === 'vc-hangout')?.members[0]
        ?.videoOn,
    ).toBe(true);

    alice.send({
      type: 'call:ring',
      callId: 'call-99',
      targetPeerId: 'bob-id',
      video: true,
    });
    const incoming = await bob.waitFor('call:incoming');
    expect(incoming.callId).toBe('call-99');
    expect(incoming.video).toBe(true);
    expect(incoming.target).toBe('direct');

    bob.send({ type: 'call:accept', callId: 'call-99', toPeerId: 'alice-id' });
    const accepted = await alice.waitFor('call:accepted');
    expect(accepted.fromPeerId).toBe('bob-id');

    alice.send({
      type: 'rtc:signal',
      toPeerId: 'bob-id',
      purpose: 'call',
      data: { sdp: 'v=0...', type: 'offer' },
    });
    const sig = await bob.waitFor('rtc:signal');
    expect(sig.fromPeerId).toBe('alice-id');
    expect(sig.purpose).toBe('call');

    alice.send({
      type: 'e2ee:relay',
      toPeerId: 'bob-id',
      envelope: { ciphertext: 'opaque-base64', nonce: 'n1' },
    });
    const relayed = await bob.waitFor('e2ee:relay');
    expect(relayed.fromPeerId).toBe('alice-id');
    expect(relayed.envelope).toEqual({ ciphertext: 'opaque-base64', nonce: 'n1' });

    alice.close();
    const afterLeave = await bob.waitFor('vc:list', (m) =>
      (m.voiceChannels.find((c) => c.id === 'vc-hangout')?.members.length ?? 0) === 0,
    );
    expect(
      afterLeave.voiceChannels.find((c) => c.id === 'vc-hangout')?.members.length,
    ).toBe(0);
    const leftEvent = await bob.waitFor('peer:left');
    expect(leftEvent.peerId).toBe('alice-id');

    const healthResp = await fetch(`http://127.0.0.1:${server.port}/health`);
    expect(healthResp.status).toBe(200);
    const health = (await healthResp.json()) as {
      zeroKnowledge: boolean;
      passcodeRequired: boolean;
      turnMintingEnabled: boolean;
    };
    expect(health.zeroKnowledge).toBe(true);
    expect(health.passcodeRequired).toBe(false);
    expect(health.turnMintingEnabled).toBe(false);

    // Without CF TURN secrets, endpoint fails cleanly with 503.
    const unconfiguredTurn = await fetch(
      `http://127.0.0.1:${server.port}/api/turn-credentials`,
      { method: 'POST' },
    );
    expect(unconfiguredTurn.status).toBe(503);

    bob.close();
  });

  it('enforces constant-time ACCESS_PASSCODE gate and mints short-lived TURN credentials', async () => {
    expect(constantTimeEqualStr('alpha-1', 'alpha-1')).toBe(true);
    expect(constantTimeEqualStr('alpha-1', 'alpha-2')).toBe(false);
    expect(constantTimeEqualStr('short', 'much-longer')).toBe(false);
    expect(isAuthorizedPasscode(undefined, '')).toBe(true);
    expect(isAuthorizedPasscode('secret-pass', 'wrong')).toBe(false);
    expect(isAuthorizedPasscode('secret-pass', 'secret-pass')).toBe(true);

    const mockFetch: typeof fetch = async (input, init) => {
      expect(String(input)).toContain('rtc.live.cloudflare.com/v1/turn/keys/test-key/credentials/generate-ice-servers');
      expect(init?.method).toBe('POST');
      return new Response(
        JSON.stringify({
          iceServers: [
            {
              urls: ['turns:turn.cloudflare.com:443?transport=tcp'],
              username: 'ephemeral-user',
              credential: 'ephemeral-cred',
            },
          ],
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const minted = await mintCloudflareTurnCredentials({
      turnKeyId: 'test-key',
      turnApiToken: 'test-token',
      ttlSeconds: 3600,
      fetchImpl: mockFetch,
    });
    expect(minted.status).toBe(200);
    expect(minted.body.ttlSeconds).toBe(3600);
    expect(Array.isArray(minted.body.iceServers)).toBe(true);

    const gated = await startLocalSignalingServer({
      port: 0,
      host: '127.0.0.1',
      accessPasscode: 'group-secret-99',
      cfTurnKeyId: 'test-key',
      cfTurnApiToken: 'test-token',
      fetchImpl: mockFetch,
    });
    try {
      const denied = await fetch(`http://127.0.0.1:${gated.port}/api/turn-credentials`, {
        method: 'POST',
      });
      expect(denied.status).toBe(401);

      const allowed = await fetch(`http://127.0.0.1:${gated.port}/api/turn-credentials`, {
        method: 'POST',
        headers: { 'X-Veil-Passcode': 'group-secret-99' },
      });
      expect(allowed.status).toBe(200);
      const data = (await allowed.json()) as { iceServers: unknown[]; ttlSeconds: number };
      expect(data.iceServers.length).toBe(1);
      expect(data.ttlSeconds).toBe(3600);

      // WebSocket with wrong passcode must fail upgrade
      await expect(
        connectClient(`${gated.url}/ws/gated-room?passcode=nope`),
      ).rejects.toThrow();

      // WebSocket with valid passcode connects cleanly
      const client = await connectClient(
        `${gated.url}/ws/gated-room?passcode=group-secret-99`,
      );
      client.send({
        type: 'hello',
        roomId: 'gated-room',
        peer: {
          peerId: 'p1',
          displayName: 'GateTester',
          deviceId: 'd1',
          signPublicKey: 's1',
          dhPublicKey: 'k1',
          createdAt: 1,
        },
      });
      const welcome = await client.waitFor('welcome');
      expect(welcome.roomId).toBe('gated-room');
      client.close();
    } finally {
      await gated.close();
    }
  });
});
