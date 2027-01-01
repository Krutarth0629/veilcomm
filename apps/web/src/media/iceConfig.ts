import type { NetworkSettings } from '../types';

export const DEFAULT_STUN_URLS = [
  'stun:stun.cloudflare.com:3478',
  'stun:stun.l.google.com:19302',
];

export function deriveTurnApiUrlFromSignaling(signalingUrl: string): string {
  const trimmed = signalingUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.startsWith('wss://')) {
    return `https://${trimmed.slice('wss://'.length)}/api/turn-credentials`;
  }
  if (trimmed.startsWith('ws://')) {
    return `http://${trimmed.slice('ws://'.length)}/api/turn-credentials`;
  }
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return `${trimmed}/api/turn-credentials`;
  }
  return '';
}

export function normalizeTurnUrls(
  urls: string[],
  forceTurnTls443: boolean,
): string[] {
  const out: string[] = [];
  for (const raw of urls) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    out.push(trimmed);
    if (forceTurnTls443 && trimmed.startsWith('turn:')) {
      // Automatically add TURN over TLS on port 443 for CGNAT / campus Wi-Fi / international traversal.
      const withoutProto = trimmed.slice('turn:'.length).split('?')[0] ?? '';
      const host = withoutProto.split(':')[0] ?? withoutProto;
      if (host) {
        const tls443 = `turns:${host}:443?transport=tcp`;
        if (!out.includes(tls443)) {
          out.push(tls443);
        }
      }
    }
  }
  return out;
}

/**
 * Fetches short-lived ephemeral TURN credentials (TTL 3600s) from the signaling
 * Worker's `POST /api/turn-credentials` endpoint (or custom `turnApiUrl`) so zero
 * long-lived TURN API secrets ever exist in the public frontend bundle.
 *
 * Manual static TURN URLs in Network Settings remain supported as an override.
 */
export async function buildRtcConfiguration(
  settings: NetworkSettings,
): Promise<RTCConfiguration> {
  const iceServers: RTCIceServer[] = [];

  const stuns = settings.stunUrls.filter((u) => u.trim().length > 0);
  if (stuns.length > 0) {
    iceServers.push({ urls: stuns });
  }

  let turnUrls = settings.turnUrls.filter((u) => u.trim().length > 0);
  const turnUsername = settings.turnUsername.trim();
  const turnCredential = settings.turnCredential.trim();

  if (turnUrls.length > 0) {
    // User provided explicit manual TURN override in local settings / env.
    turnUrls = normalizeTurnUrls(turnUrls, settings.forceTurnTls443);
    const server: RTCIceServer = { urls: turnUrls };
    if (turnUsername) server.username = turnUsername;
    if (turnCredential) server.credential = turnCredential;
    iceServers.push(server);
  } else {
    // Fetch short-lived ephemeral TURN credentials from the signaling server.
    const apiUrl =
      settings.turnApiUrl.trim() ||
      deriveTurnApiUrlFromSignaling(settings.signalingUrl);
    if (apiUrl) {
      try {
        const headers: Record<string, string> = {
          Accept: 'application/json',
        };
        if (settings.accessPasscode.trim()) {
          headers['X-Veil-Passcode'] = settings.accessPasscode.trim();
        }
        const resp = await fetch(apiUrl, {
          method: 'POST',
          headers,
        });
        if (resp.ok) {
          const json = (await resp.json()) as {
            iceServers?: RTCIceServer | RTCIceServer[];
          };
          if (json.iceServers) {
            const list = Array.isArray(json.iceServers)
              ? json.iceServers
              : [json.iceServers];
            iceServers.push(...list);
          }
        }
      } catch {
        // Gracefully continue with STUN-only direct P2P when server TURN isn't configured.
      }
    }
  }

  return {
    iceServers,
    iceTransportPolicy: settings.iceTransportPolicy,
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
    iceCandidatePoolSize: 4,
  };
}

export function getDefaultNetworkSettings(): NetworkSettings {
  const envSig = (import.meta.env.VITE_SIGNALING_URL as string | undefined)?.trim();
  const envStun = (import.meta.env.VITE_STUN_URLS as string | undefined)?.trim();
  const envTurn = (import.meta.env.VITE_TURN_URLS as string | undefined)?.trim();
  const envTurnUser = (import.meta.env.VITE_TURN_USERNAME as string | undefined)?.trim();
  const envTurnCred = (import.meta.env.VITE_TURN_CREDENTIAL as string | undefined)?.trim();
  const envTurnApi = (import.meta.env.VITE_TURN_API_URL as string | undefined)?.trim();
  const envPolicy = (import.meta.env.VITE_ICE_TRANSPORT_POLICY as string | undefined)?.trim();

  const hostDefault =
    typeof window !== 'undefined' && window.location.protocol === 'https:'
      ? `wss://${window.location.host}`
      : 'ws://127.0.0.1:8787';

  return {
    signalingUrl: envSig || hostDefault,
    accessPasscode: '',
    stunUrls: envStun
      ? envStun.split(',').map((s) => s.trim()).filter(Boolean)
      : [...DEFAULT_STUN_URLS],
    turnUrls: envTurn
      ? envTurn.split(',').map((s) => s.trim()).filter(Boolean)
      : [],
    turnUsername: envTurnUser || '',
    turnCredential: envTurnCred || '',
    turnApiUrl: envTurnApi || '',
    forceTurnTls443: true,
    iceTransportPolicy: envPolicy === 'relay' ? 'relay' : 'all',
    roomId: 'veil-private-hq',
    roomName: 'Private HQ',
    sfuProvider: 'p2p-mesh',
    livekitUrl: '',
  };
}
