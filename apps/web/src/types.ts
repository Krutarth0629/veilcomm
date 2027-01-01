import type { PublicIdentity } from '@veilcomm/crypto';

export type AutoDeleteTimer = 'off' | 'after-view' | '5m' | '1h' | '24h';

export type SnapMode = 'normal' | 'view-once' | 'timed-3' | 'timed-5' | 'timed-10';

export type ChatFolder = 'all' | 'dms' | 'groups' | 'unread';

export interface PollOption {
  id: string;
  text: string;
  votes: string[]; // peerIds
}

export interface PollData {
  question: string;
  multiChoice: boolean;
  options: PollOption[];
}

export interface AttachmentMeta {
  id: string;
  transferId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  kind: 'file' | 'image' | 'video' | 'voice' | 'video-note' | 'sticker';
  durationSec?: number;
  spoiler?: boolean;
  snapMode?: SnapMode;
  viewedByMe?: boolean;
  replayedByMe?: boolean;
  waveform?: number[];
  localMediaId?: string;
}

export interface ChatMessage {
  id: string;
  chatId: string; // 'saved', 'channel:<slug>', or 'dm:<peerId>'
  senderPeerId: string;
  senderName: string;
  text: string;
  createdAt: number;
  editedAt?: number;
  deletedForEveryone?: boolean;
  silent?: boolean;
  scheduledFor?: number;
  replyToId?: string;
  reactions: Record<string, string[]>; // emoji -> peerIds
  pinned?: boolean;
  poll?: PollData;
  attachment?: AttachmentMeta;
  autoDeleteTimer?: AutoDeleteTimer;
  expiresAt?: number;
  viewedAt?: number;
  status: 'sending' | 'sent' | 'delivered' | 'scheduled' | 'failed';
  transport?: 'p2p-dc' | 'e2ee-relay' | 'local';
}

export interface TextChannel {
  id: string; // e.g. 'general', 'random', 'clips'
  name: string;
  description: string;
  autoDeleteTimer: AutoDeleteTimer;
}

export interface PeerRecord {
  identity: PublicIdentity;
  online: boolean;
  verified: boolean;
  verifiedAt?: number;
  lastSeenAt: number;
  streakCount: number;
  streakLastDay: string | null; // YYYY-MM-DD local date when mutual snap/msg happened
  myLastSentDay: string | null;
  peerLastSentDay: string | null;
  autoDeleteTimer: AutoDeleteTimer;
}

export interface StoryItem {
  id: string;
  authorPeerId: string;
  authorName: string;
  kind: 'text' | 'image' | 'video';
  text?: string;
  bgColor?: string;
  mediaId?: string;
  mimeType?: string;
  dataUrl?: string; // compact preview or encrypted inline image for P2P sync
  createdAt: number;
  expiresAt: number; // createdAt + 24h
  viewers: Array<{ peerId: string; name: string; viewedAt: number }>;
}

export interface SavedGalleryItem {
  id: string;
  mediaId: string;
  fileName: string;
  mimeType: string;
  kind: 'photo' | 'video';
  sizeBytes: number;
  durationSec?: number;
  createdAt: number;
  caption?: string;
}

export interface CustomSticker {
  id: string;
  packName: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  createdAt: number;
}

export interface NetworkSettings {
  signalingUrl: string;
  accessPasscode: string;
  stunUrls: string[];
  turnUrls: string[];
  turnUsername: string;
  turnCredential: string;
  turnApiUrl: string;
  forceTurnTls443: boolean;
  iceTransportPolicy: 'all' | 'relay';
  roomId: string;
  roomName: string;
  sfuProvider: 'p2p-mesh' | 'livekit-ready';
  livekitUrl: string;
}

export interface ConnectionTelemetry {
  peerId: string;
  connectionState: RTCPeerConnectionState;
  iceState: RTCIceConnectionState;
  rttMs: number | null;
  route: 'direct' | 'relay' | 'unknown';
  localCandidateType: string;
  remoteCandidateType: string;
  dataChannelOpen: boolean;
  speaking: boolean;
}

export interface TransferProgress {
  transferId: string;
  chatId: string;
  fileName: string;
  mimeType: string;
  totalBytes: number;
  transferredBytes: number;
  direction: 'send' | 'receive';
  paused: boolean;
  status: 'active' | 'paused' | 'verifying' | 'done' | 'error';
  sha256?: string;
  error?: string;
}

export interface IncomingCallState {
  callId: string;
  fromPeer: PublicIdentity;
  video: boolean;
  channelId?: string;
  target: 'direct' | 'room';
  receivedAt: number;
}

export interface ActiveCallSession {
  mode: 'vc' | 'direct';
  channelId?: string;
  channelName?: string;
  targetPeerId?: string;
  video: boolean;
  muted: boolean;
  deafened: boolean;
  screenSharing: boolean;
  startedAt: number;
}

export interface DecryptedChatPayload {
  kind:
    | 'chat:msg'
    | 'chat:edit'
    | 'chat:delete'
    | 'chat:react'
    | 'chat:pin'
    | 'chat:poll-vote'
    | 'chat:autodelete'
    | 'chat:viewed'
    | 'story:post'
    | 'story:view'
    | 'story:sync-req'
    | 'file:offer'
    | 'file:chunk-b64'
    | 'file:complete'
    | 'file:pause'
    | 'file:resume'
    | 'room:meta';
  data: unknown;
}
