export interface SignalingPeer {
  peerId: string;
  displayName: string;
  deviceId: string;
  signPublicKey: string;
  dhPublicKey: string;
  createdAt: number;
  connectedAt: number;
}

export interface VoiceMemberState {
  peerId: string;
  displayName: string;
  muted: boolean;
  deafened: boolean;
  videoOn: boolean;
  screenSharing: boolean;
  joinedAt: number;
}

export interface VoiceChannelState {
  id: string;
  name: string;
  createdBy: string;
  isDefault: boolean;
  members: VoiceMemberState[];
}

export type SignalPurpose = 'data' | 'vc' | 'call';

export type ClientToServerMessage =
  | { type: 'hello'; roomId: string; peer: Omit<SignalingPeer, 'connectedAt'> }
  | { type: 'vc:create'; name: string }
  | { type: 'vc:join'; channelId: string }
  | { type: 'vc:leave'; channelId: string }
  | {
      type: 'vc:state';
      channelId: string;
      muted: boolean;
      deafened: boolean;
      videoOn: boolean;
      screenSharing: boolean;
    }
  | {
      type: 'call:ring';
      callId: string;
      targetPeerId: string | 'room';
      video: boolean;
      channelId?: string;
    }
  | { type: 'call:accept'; callId: string; toPeerId: string }
  | { type: 'call:decline'; callId: string; toPeerId: string; reason?: string }
  | { type: 'call:cancel'; callId: string; toPeerId: string | 'room' }
  | {
      type: 'rtc:signal';
      toPeerId: string;
      channelId?: string;
      purpose: SignalPurpose;
      data: unknown;
    }
  | {
      type: 'e2ee:relay';
      toPeerId: string | '*';
      envelope: unknown;
    }
  | { type: 'ping'; ts: number };

export type ServerToClientMessage =
  | {
      type: 'welcome';
      roomId: string;
      selfPeerId: string;
      peers: SignalingPeer[];
      voiceChannels: VoiceChannelState[];
    }
  | { type: 'peer:joined'; peer: SignalingPeer }
  | { type: 'peer:left'; peerId: string }
  | { type: 'vc:list'; voiceChannels: VoiceChannelState[] }
  | {
      type: 'call:incoming';
      callId: string;
      fromPeer: SignalingPeer;
      video: boolean;
      channelId?: string;
      target: 'direct' | 'room';
    }
  | { type: 'call:accepted'; callId: string; fromPeerId: string }
  | {
      type: 'call:declined';
      callId: string;
      fromPeerId: string;
      reason?: string;
    }
  | { type: 'call:cancelled'; callId: string; fromPeerId: string }
  | {
      type: 'rtc:signal';
      fromPeerId: string;
      channelId?: string;
      purpose: SignalPurpose;
      data: unknown;
    }
  | {
      type: 'e2ee:relay';
      fromPeerId: string;
      toPeerId: string | '*';
      envelope: unknown;
    }
  | { type: 'pong'; ts: number; serverTs: number }
  | { type: 'error'; code: string; message: string };

export const DEFAULT_VOICE_CHANNELS = [
  { id: 'vc-hangout', name: 'hangout' },
  { id: 'vc-gaming', name: 'gaming' },
  { id: 'vc-study', name: 'study' },
] as const;

export function sanitizeChannelSlug(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/^#+/, '')
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'voice'
  );
}
