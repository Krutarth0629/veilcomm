import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  createSignedInvite,
  decodeInviteInput,
  encodeInviteLink,
  generateIdentity,
  initRatchetSession,
  ratchetDecryptText,
  ratchetEncryptText,
  toPublicIdentity,
  verifySignedInvite,
  type ChunkedMediaStore,
  type EncryptedVault,
  type IdentityKeyPair,
  type PublicIdentity,
  type RatchetEnvelope,
  type RatchetSession,
} from '@veilcomm/crypto';
import type {
  ServerToClientMessage,
  SignalingPeer,
  VoiceChannelState,
} from '@veilcomm/signaling-protocol';
import { getDefaultNetworkSettings } from '../media/iceConfig';
import {
  createFileOffer,
  finalizeIncomingFile,
  receiveAndDecryptBinaryFrame,
  sendEncryptedFileChunks,
  type FileOfferMeta,
  type IncomingFileAssembler,
} from '../media/fileTransfer';
import { P2PMeshTransport } from '../media/P2PMeshTransport';
import type { MediaSignalPayload } from '../media/MediaTransport';
import { sounds } from '../media/ringtone';
import { SignalingClient } from '../net/signalingClient';
import {
  clearVaultProfile,
  createUnlockedVault,
  getActiveProfileNamespace,
  loadVaultHeader,
  unlockExistingVault,
  type VaultStateSnapshot,
} from './storage';
import { saveBlobToDevice, sendNativeNotification } from '../utils/tauriBridge';
import type {
  ActiveCallSession,
  AutoDeleteTimer,
  ChatFolder,
  ChatMessage,
  ConnectionTelemetry,
  CustomSticker,
  DecryptedChatPayload,
  IncomingCallState,
  NetworkSettings,
  PeerRecord,
  PollData,
  SavedGalleryItem,
  SnapMode,
  StoryItem,
  TextChannel,
  TransferProgress,
} from '../types';

export const DEFAULT_TEXT_CHANNELS: TextChannel[] = [
  { id: 'general', name: 'general', description: 'Private E2EE group chat', autoDeleteTimer: 'off' },
  { id: 'clips', name: 'clips', description: 'Photos, videos & unlimited P2P files', autoDeleteTimer: 'off' },
  { id: 'random', name: 'random', description: 'Memes, stickers, polls & late-night chat', autoDeleteTimer: 'off' },
];

export const DEFAULT_VOICE_CHANNELS_CLIENT: VoiceChannelState[] = [
  { id: 'vc-hangout', name: 'hangout', createdBy: 'system', isDefault: true, members: [] },
  { id: 'vc-gaming', name: 'gaming', createdBy: 'system', isDefault: true, members: [] },
  { id: 'vc-study', name: 'study', createdBy: 'system', isDefault: true, members: [] },
];

function todayKey(ts = Date.now()): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function yesterdayKey(ts = Date.now()): string {
  return todayKey(ts - 24 * 60 * 60 * 1000);
}

export function isStreakExpiringSoon(peer: PeerRecord): boolean {
  if (peer.streakCount <= 0) return false;
  const today = todayKey();
  const alreadyMutualToday =
    peer.myLastSentDay === today && peer.peerLastSentDay === today;
  if (alreadyMutualToday) return false;
  const now = new Date();
  const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
  const hoursLeft = (endOfDay.getTime() - now.getTime()) / (1000 * 60 * 60);
  return hoursLeft <= 8;
}

export function autoDeleteMs(timer: AutoDeleteTimer): number | null {
  switch (timer) {
    case '5m':
      return 5 * 60 * 1000;
    case '1h':
      return 60 * 60 * 1000;
    case '24h':
      return 24 * 60 * 60 * 1000;
    default:
      return null;
  }
}

export interface ToastItem {
  id: string;
  text: string;
  kind: 'info' | 'success' | 'error';
}

export interface AppContextValue {
  profile: string;
  vaultExists: boolean;
  unlocked: boolean;
  busy: boolean;
  authError: string | null;
  identity: IdentityKeyPair | null;
  signalingStatus: 'connecting' | 'open' | 'closed';
  network: NetworkSettings;
  peers: Record<string, PeerRecord>;
  textChannels: TextChannel[];
  voiceChannels: VoiceChannelState[];
  activeChatId: string;
  activeFolder: ChatFolder;
  messages: Record<string, ChatMessage[]>;
  unread: Record<string, number>;
  stories: StoryItem[];
  gallery: SavedGalleryItem[];
  stickers: CustomSticker[];
  telemetry: Record<string, ConnectionTelemetry>;
  localSpeaking: boolean;
  localStream: MediaStream | null;
  remoteStreams: Record<string, MediaStream>;
  activeCall: ActiveCallSession | null;
  incomingCall: IncomingCallState | null;
  transfers: Record<string, TransferProgress>;
  toasts: ToastItem[];
  pendingInviteUrl: string | null;
  mediaStore: ChunkedMediaStore | null;
  // Auth / vault
  setupNewVault: (
    displayName: string,
    passphrase: string,
    inviteInput?: string,
    accessPasscode?: string,
  ) => Promise<void>;
  unlockVault: (passphrase: string) => Promise<void>;
  lockVault: () => void;
  resetVault: () => void;
  // Navigation
  setActiveChatId: (chatId: string) => void;
  setActiveFolder: (folder: ChatFolder) => void;
  createTextChannel: (name: string) => void;
  createVoiceChannel: (name: string) => void;
  // Chat
  sendTextMessage: (params: {
    chatId: string;
    text: string;
    replyToId?: string;
    silent?: boolean;
    scheduledFor?: number;
  }) => Promise<void>;
  editMessage: (chatId: string, msgId: string, newText: string) => Promise<void>;
  deleteMessageForEveryone: (chatId: string, msgId: string) => Promise<void>;
  toggleReaction: (chatId: string, msgId: string, emoji: string) => Promise<void>;
  togglePin: (chatId: string, msgId: string) => Promise<void>;
  createPoll: (chatId: string, poll: PollData) => Promise<void>;
  votePoll: (chatId: string, msgId: string, optionId: string) => Promise<void>;
  setChatAutoDelete: (chatId: string, timer: AutoDeleteTimer) => Promise<void>;
  markMessageViewed: (chatId: string, msgId: string, markReplayed?: boolean) => Promise<void>;
  // Media & Files
  sendMediaFile: (params: {
    chatId: string;
    blob: Blob;
    fileName: string;
    kind: 'file' | 'image' | 'video' | 'voice' | 'video-note' | 'sticker';
    caption?: string;
    durationSec?: number;
    spoiler?: boolean;
    snapMode?: SnapMode;
    waveform?: number[];
    saveToGallery?: boolean;
  }) => Promise<void>;
  toggleTransferPause: (transferId: string) => void;
  cancelTransfer: (transferId: string) => void;
  saveToLocalGallery: (params: {
    blob: Blob;
    fileName: string;
    kind: 'photo' | 'video';
    durationSec?: number;
    caption?: string;
    existingMediaId?: string;
  }) => Promise<SavedGalleryItem | null>;
  deleteGalleryItem: (id: string) => Promise<void>;
  exportMediaToDevice: (mediaId: string, fileName: string) => Promise<void>;
  loadMediaBlob: (mediaId: string) => Promise<Blob | null>;
  // Stories
  postStory: (params: {
    kind: 'text' | 'image' | 'video';
    text?: string;
    bgColor?: string;
    blob?: Blob;
    fileName?: string;
  }) => Promise<void>;
  markStoryViewed: (storyId: string) => Promise<void>;
  // Stickers
  addCustomSticker: (file: File, packName?: string) => Promise<void>;
  deleteCustomSticker: (id: string) => void;
  // Voice Channels & Direct Calls
  joinVoiceChannel: (channelId: string, withVideo?: boolean) => Promise<void>;
  leaveVoiceChannel: () => void;
  toggleMute: () => void;
  toggleDeafen: () => void;
  toggleCamera: () => Promise<void>;
  toggleScreenShare: () => Promise<void>;
  ringPeer: (targetPeerId: string | 'room', video: boolean, channelId?: string) => Promise<void>;
  acceptIncomingCall: () => Promise<void>;
  declineIncomingCall: () => void;
  // Peers, Invites, Verification & Settings
  generateInviteLink: () => Promise<string>;
  redeemInvite: (inviteInput: string) => Promise<{ ok: boolean; message: string }>;
  setPeerVerified: (peerId: string, verified: boolean) => void;
  updateNetworkSettings: (next: NetworkSettings) => void;
  dismissToast: (id: string) => void;
  pushToast: (text: string, kind?: ToastItem['kind']) => void;
  clearPendingInvite: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function fileToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Read failed'));
    reader.readAsDataURL(blob);
  });
}

function getChatTargets(chatId: string, peers: Record<string, PeerRecord>): string[] {
  if (chatId === 'saved') return [];
  if (chatId.startsWith('dm:')) {
    const id = chatId.slice(3);
    return peers[id] ? [id] : [];
  }
  return Object.keys(peers);
}

function updatePeerStreak(
  peer: PeerRecord,
  direction: 'sent' | 'received',
  ts = Date.now(),
): PeerRecord {
  const today = todayKey(ts);
  const yest = yesterdayKey(ts);
  const next: PeerRecord = {
    ...peer,
    lastSeenAt: Math.max(peer.lastSeenAt, ts),
    myLastSentDay: direction === 'sent' ? today : peer.myLastSentDay,
    peerLastSentDay: direction === 'received' ? today : peer.peerLastSentDay,
  };
  if (
    next.myLastSentDay === today &&
    next.peerLastSentDay === today &&
    next.streakLastDay !== today
  ) {
    if (next.streakLastDay === yest) {
      next.streakCount += 1;
    } else {
      next.streakCount = 1;
    }
    next.streakLastDay = today;
  } else if (
    next.streakLastDay &&
    next.streakLastDay !== today &&
    next.streakLastDay !== yest
  ) {
    // Streak expired after missing a full day
    next.streakCount = 0;
    next.streakLastDay = null;
  }
  return next;
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const profile = useMemo(() => getActiveProfileNamespace(), []);
  const [vaultExists, setVaultExists] = useState(() => Boolean(loadVaultHeader(profile)));
  const [unlocked, setUnlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [pendingInviteUrl, setPendingInviteUrl] = useState<string | null>(() => {
    if (typeof window !== 'undefined' && window.location.hash.includes('#invite=')) {
      return window.location.href;
    }
    return null;
  });

  const [identity, setIdentity] = useState<IdentityKeyPair | null>(null);
  const [signalingStatus, setSignalingStatus] = useState<'connecting' | 'open' | 'closed'>('closed');
  const [network, setNetwork] = useState<NetworkSettings>(() => getDefaultNetworkSettings());
  const [peers, setPeers] = useState<Record<string, PeerRecord>>({});
  const [textChannels, setTextChannels] = useState<TextChannel[]>(DEFAULT_TEXT_CHANNELS);
  const [voiceChannels, setVoiceChannels] = useState<VoiceChannelState[]>(DEFAULT_VOICE_CHANNELS_CLIENT);
  const [activeChatId, setActiveChatIdState] = useState<string>('channel:general');
  const [activeFolder, setActiveFolder] = useState<ChatFolder>('all');
  const [messages, setMessages] = useState<Record<string, ChatMessage[]>>({});
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [stories, setStories] = useState<StoryItem[]>([]);
  const [gallery, setGallery] = useState<SavedGalleryItem[]>([]);
  const [stickers, setStickers] = useState<CustomSticker[]>([]);
  const [telemetry, setTelemetry] = useState<Record<string, ConnectionTelemetry>>({});
  const [localSpeaking, setLocalSpeaking] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);
  const [incomingCall, setIncomingCall] = useState<IncomingCallState | null>(null);
  const [transfers, setTransfers] = useState<Record<string, TransferProgress>>({});
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const vaultRef = useRef<EncryptedVault | null>(null);
  const mediaStoreRef = useRef<ChunkedMediaStore | null>(null);
  const signalingRef = useRef<SignalingClient | null>(null);
  const transportRef = useRef<P2PMeshTransport | null>(null);
  const ratchetsRef = useRef<Record<string, RatchetSession>>({});
  const identityRef = useRef<IdentityKeyPair | null>(null);
  const peersRef = useRef<Record<string, PeerRecord>>({});
  const networkRef = useRef<NetworkSettings>(network);
  const activeChatRef = useRef<string>(activeChatId);
  const activeCallRef = useRef<ActiveCallSession | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const cameraTrackBackupRef = useRef<MediaStreamTrack | null>(null);
  const incomingAssemblersRef = useRef<Map<string, IncomingFileAssembler>>(new Map());
  const transferControlRef = useRef<Map<string, { paused: boolean; cancelled: boolean }>>(new Map());
  const saveTimerRef = useRef<number | null>(null);
  const stateRef = useRef({
    textChannels,
    messages,
    stories,
    gallery,
    stickers,
    unread,
  });

  useEffect(() => { identityRef.current = identity; }, [identity]);
  useEffect(() => { peersRef.current = peers; }, [peers]);
  useEffect(() => { networkRef.current = network; }, [network]);
  useEffect(() => { activeChatRef.current = activeChatId; }, [activeChatId]);
  useEffect(() => { activeCallRef.current = activeCall; }, [activeCall]);
  useEffect(() => { localStreamRef.current = localStream; }, [localStream]);
  useEffect(() => {
    stateRef.current = { textChannels, messages, stories, gallery, stickers, unread };
  }, [textChannels, messages, stories, gallery, stickers, unread]);

  const pushToast = useCallback((text: string, kind: ToastItem['kind'] = 'info') => {
    const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, text, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const schedulePersist = useCallback(() => {
    if (!vaultRef.current || !identityRef.current) return;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const vault = vaultRef.current;
      const id = identityRef.current;
      if (!vault || !id) return;
      const snapshot: VaultStateSnapshot = {
        identity: id,
        peers: peersRef.current,
        ratchets: ratchetsRef.current,
        textChannels: stateRef.current.textChannels,
        messages: stateRef.current.messages,
        stories: stateRef.current.stories,
        gallery: stateRef.current.gallery,
        stickers: stateRef.current.stickers,
        network: networkRef.current,
        unread: stateRef.current.unread,
      };
      vault.set('snapshot', snapshot).catch(() => {});
    }, 350);
  }, []);

  useEffect(() => {
    if (unlocked) schedulePersist();
  }, [unlocked, peers, textChannels, messages, stories, gallery, stickers, network, unread, schedulePersist]);

  const ensureRatchet = useCallback(async (peerId: string): Promise<RatchetSession | null> => {
    const existing = ratchetsRef.current[peerId];
    if (existing) return existing;
    const local = identityRef.current;
    const remote = peersRef.current[peerId]?.identity;
    if (!local || !remote) return null;
    const created = await initRatchetSession(local, remote);
    ratchetsRef.current[peerId] = created;
    return created;
  }, []);

  const sendEncryptedPayloadToPeer = useCallback(
    async (
      peerId: string,
      payload: DecryptedChatPayload,
    ): Promise<'p2p-dc' | 'e2ee-relay' | null> => {
      const session = await ensureRatchet(peerId);
      if (!session) return null;
      const { envelope, session: nextSession } = await ratchetEncryptText(
        session,
        JSON.stringify(payload),
      );
      ratchetsRef.current[peerId] = nextSession;
      schedulePersist();

      const wire = JSON.stringify({ t: 'veil-ratchet', envelope });
      if (transportRef.current?.isDataChannelOpen(peerId)) {
        const ok = transportRef.current.sendData(peerId, wire);
        if (ok) return 'p2p-dc';
      }
      const relayed = signalingRef.current?.send({
        type: 'e2ee:relay',
        toPeerId: peerId,
        envelope,
      });
      return relayed ? 'e2ee-relay' : null;
    },
    [ensureRatchet, schedulePersist],
  );

  const sendEncryptedPayloadToTargets = useCallback(
    async (
      targetPeerIds: string[],
      payload: DecryptedChatPayload,
    ): Promise<'p2p-dc' | 'e2ee-relay' | 'local'> => {
      if (targetPeerIds.length === 0) return 'local';
      let usedDc = false;
      let usedRelay = false;
      for (const peerId of targetPeerIds) {
        const mode = await sendEncryptedPayloadToPeer(peerId, payload);
        if (mode === 'p2p-dc') usedDc = true;
        if (mode === 'e2ee-relay') usedRelay = true;
      }
      return usedDc ? 'p2p-dc' : usedRelay ? 'e2ee-relay' : 'local';
    },
    [sendEncryptedPayloadToPeer],
  );

  const appendMessage = useCallback((chatId: string, msg: ChatMessage) => {
    setMessages((prev) => {
      const existing = prev[chatId] ?? [];
      if (existing.some((m) => m.id === msg.id)) return prev;
      return { ...prev, [chatId]: [...existing, msg] };
    });
  }, []);

  const handleDecryptedPayload = useCallback(
    async (fromPeerId: string, payload: DecryptedChatPayload) => {
      const peerRecord = peersRef.current[fromPeerId];
      switch (payload.kind) {
        case 'chat:msg': {
          const msg = payload.data as ChatMessage;
          const mappedChatId =
            msg.chatId.startsWith('dm:') ? `dm:${fromPeerId}` : msg.chatId;
          const expiryMs = msg.autoDeleteTimer ? autoDeleteMs(msg.autoDeleteTimer) : null;
          const normalized: ChatMessage = {
            ...msg,
            chatId: mappedChatId,
            status: 'delivered',
            expiresAt: msg.expiresAt ?? (expiryMs ? Date.now() + expiryMs : undefined),
          };
          appendMessage(mappedChatId, normalized);
          if (mappedChatId !== activeChatRef.current) {
            setUnread((u) => ({ ...u, [mappedChatId]: (u[mappedChatId] ?? 0) + 1 }));
          }
          if (!normalized.silent) {
            sounds.playMessageChime();
            if (document.hidden) {
              void sendNativeNotification(
                normalized.senderName,
                normalized.attachment
                  ? `Sent ${normalized.attachment.kind}: ${normalized.attachment.fileName}`
                  : normalized.text.slice(0, 100),
              );
            }
          }
          setPeers((prev) => {
            const p = prev[fromPeerId];
            if (!p) return prev;
            return { ...prev, [fromPeerId]: updatePeerStreak(p, 'received', normalized.createdAt) };
          });
          break;
        }
        case 'chat:edit': {
          const { chatId, msgId, newText, editedAt } = payload.data as {
            chatId: string;
            msgId: string;
            newText: string;
            editedAt: number;
          };
          const mapped = chatId.startsWith('dm:') ? `dm:${fromPeerId}` : chatId;
          setMessages((prev) => ({
            ...prev,
            [mapped]: (prev[mapped] ?? []).map((m) =>
              m.id === msgId && m.senderPeerId === fromPeerId
                ? { ...m, text: newText, editedAt }
                : m,
            ),
          }));
          break;
        }
        case 'chat:delete': {
          const { chatId, msgId } = payload.data as { chatId: string; msgId: string };
          const mapped = chatId.startsWith('dm:') ? `dm:${fromPeerId}` : chatId;
          setMessages((prev) => ({
            ...prev,
            [mapped]: (prev[mapped] ?? []).map((m) =>
              m.id === msgId
                ? { ...m, text: 'Message deleted', deletedForEveryone: true, attachment: undefined, poll: undefined }
                : m,
            ),
          }));
          break;
        }
        case 'chat:react': {
          const { chatId, msgId, emoji } = payload.data as {
            chatId: string;
            msgId: string;
            emoji: string;
          };
          const mapped = chatId.startsWith('dm:') ? `dm:${fromPeerId}` : chatId;
          setMessages((prev) => ({
            ...prev,
            [mapped]: (prev[mapped] ?? []).map((m) => {
              if (m.id !== msgId) return m;
              const list = new Set(m.reactions[emoji] ?? []);
              if (list.has(fromPeerId)) list.delete(fromPeerId);
              else list.add(fromPeerId);
              return {
                ...m,
                reactions: { ...m.reactions, [emoji]: Array.from(list) },
              };
            }),
          }));
          break;
        }
        case 'chat:pin': {
          const { chatId, msgId, pinned } = payload.data as {
            chatId: string;
            msgId: string;
            pinned: boolean;
          };
          const mapped = chatId.startsWith('dm:') ? `dm:${fromPeerId}` : chatId;
          setMessages((prev) => ({
            ...prev,
            [mapped]: (prev[mapped] ?? []).map((m) =>
              m.id === msgId ? { ...m, pinned } : m,
            ),
          }));
          break;
        }
        case 'chat:poll-vote': {
          const { chatId, msgId, optionId } = payload.data as {
            chatId: string;
            msgId: string;
            optionId: string;
          };
          const mapped = chatId.startsWith('dm:') ? `dm:${fromPeerId}` : chatId;
          setMessages((prev) => ({
            ...prev,
            [mapped]: (prev[mapped] ?? []).map((m) => {
              if (m.id !== msgId || !m.poll) return m;
              const options = m.poll.options.map((opt) => {
                const votes = new Set(opt.votes);
                if (opt.id === optionId) {
                  if (votes.has(fromPeerId)) votes.delete(fromPeerId);
                  else votes.add(fromPeerId);
                } else if (!m.poll?.multiChoice) {
                  votes.delete(fromPeerId);
                }
                return { ...opt, votes: Array.from(votes) };
              });
              return { ...m, poll: { ...m.poll, options } };
            }),
          }));
          break;
        }
        case 'chat:autodelete': {
          const { chatId, timer } = payload.data as {
            chatId: string;
            timer: AutoDeleteTimer;
          };
          if (chatId.startsWith('dm:')) {
            setPeers((prev) => {
              const p = prev[fromPeerId];
              if (!p) return prev;
              return { ...prev, [fromPeerId]: { ...p, autoDeleteTimer: timer } };
            });
          } else if (chatId.startsWith('channel:')) {
            const slug = chatId.slice(8);
            setTextChannels((prev) =>
              prev.map((c) => (c.id === slug ? { ...c, autoDeleteTimer: timer } : c)),
            );
          }
          break;
        }
        case 'chat:viewed': {
          const { chatId, msgId } = payload.data as { chatId: string; msgId: string };
          const mapped = chatId.startsWith('dm:') ? `dm:${fromPeerId}` : chatId;
          setMessages((prev) => ({
            ...prev,
            [mapped]: (prev[mapped] ?? []).map((m) =>
              m.id === msgId ? { ...m, viewedAt: Date.now() } : m,
            ),
          }));
          break;
        }
        case 'story:post': {
          const story = payload.data as StoryItem;
          if (story.expiresAt <= Date.now()) break;
          setStories((prev) => {
            if (prev.some((s) => s.id === story.id)) return prev;
            return [story, ...prev];
          });
          break;
        }
        case 'story:view': {
          const { storyId, viewerName, viewedAt } = payload.data as {
            storyId: string;
            viewerName: string;
            viewedAt: number;
          };
          setStories((prev) =>
            prev.map((s) => {
              if (s.id !== storyId) return s;
              if (s.viewers.some((v) => v.peerId === fromPeerId)) return s;
              return {
                ...s,
                viewers: [...s.viewers, { peerId: fromPeerId, name: viewerName, viewedAt }],
              };
            }),
          );
          break;
        }
        case 'story:sync-req': {
          const mine = stateRef.current.stories.filter(
            (s) =>
              s.authorPeerId === identityRef.current?.peerId &&
              s.expiresAt > Date.now(),
          );
          for (const st of mine) {
            void sendEncryptedPayloadToPeer(fromPeerId, { kind: 'story:post', data: st });
          }
          break;
        }
        case 'file:offer': {
          const offer = payload.data as FileOfferMeta;
          const mappedChatId = offer.chatId.startsWith('dm:')
            ? `dm:${fromPeerId}`
            : offer.chatId;
          incomingAssemblersRef.current.set(offer.transferId, {
            offer: { ...offer, chatId: mappedChatId },
            receivedChunks: new Map(),
            chunkHashes: [],
            receivedBytes: 0,
            paused: false,
          });
          setTransfers((prev) => ({
            ...prev,
            [offer.transferId]: {
              transferId: offer.transferId,
              chatId: mappedChatId,
              fileName: offer.fileName,
              mimeType: offer.mimeType,
              totalBytes: offer.totalBytes,
              transferredBytes: 0,
              direction: 'receive',
              paused: false,
              status: 'active',
            },
          }));
          appendMessage(mappedChatId, {
            id: offer.messageId,
            chatId: mappedChatId,
            senderPeerId: fromPeerId,
            senderName: offer.senderName || peerRecord?.identity.displayName || 'Peer',
            text: '',
            createdAt: Date.now(),
            reactions: {},
            status: 'delivered',
            transport: 'p2p-dc',
            attachment: {
              id: offer.transferId,
              transferId: offer.transferId,
              fileName: offer.fileName,
              mimeType: offer.mimeType,
              sizeBytes: offer.totalBytes,
              sha256: '',
              kind: offer.kind,
              durationSec: offer.durationSec,
              spoiler: offer.spoiler,
              snapMode: (offer.snapMode as SnapMode | undefined) ?? 'normal',
              waveform: offer.waveform,
            },
          });
          if (mappedChatId !== activeChatRef.current) {
            setUnread((u) => ({ ...u, [mappedChatId]: (u[mappedChatId] ?? 0) + 1 }));
          }
          setPeers((prev) => {
            const p = prev[fromPeerId];
            if (!p) return prev;
            return { ...prev, [fromPeerId]: updatePeerStreak(p, 'received') };
          });
          break;
        }
        case 'file:complete': {
          const { transferId, sha256 } = payload.data as {
            transferId: string;
            sha256: string;
          };
          const assembler = incomingAssemblersRef.current.get(transferId);
          if (!assembler) break;
          setTransfers((prev) => {
            const cur = prev[transferId];
            return cur ? { ...prev, [transferId]: { ...cur, status: 'verifying' } } : prev;
          });
          try {
            const { blob, sha256: actualSha, verified } = await finalizeIncomingFile(
              assembler,
              sha256,
            );
            incomingAssemblersRef.current.delete(transferId);
            const mediaId = `rx-${transferId}`;
            if (mediaStoreRef.current) {
              await mediaStoreRef.current.saveWholeBlob(
                mediaId,
                blob,
                assembler.offer.fileName,
              );
            }
            setMessages((prev) => ({
              ...prev,
              [assembler.offer.chatId]: (prev[assembler.offer.chatId] ?? []).map((m) =>
                m.attachment?.transferId === transferId
                  ? {
                      ...m,
                      attachment: {
                        ...m.attachment,
                        sha256: actualSha,
                        localMediaId: mediaId,
                      },
                    }
                  : m,
              ),
            }));
            setTransfers((prev) => {
              const cur = prev[transferId];
              if (!cur) return prev;
              return {
                ...prev,
                [transferId]: {
                  ...cur,
                  transferredBytes: cur.totalBytes,
                  sha256: actualSha,
                  status: verified ? 'done' : 'error',
                  error: verified ? undefined : 'SHA-256 verification failed',
                },
              };
            });
            if (verified) {
              sounds.playMessageChime();
              pushToast(`Received ${assembler.offer.fileName} (SHA-256 verified)`, 'success');
            } else {
              pushToast(`Integrity mismatch for ${assembler.offer.fileName}`, 'error');
            }
          } catch (err) {
            setTransfers((prev) => {
              const cur = prev[transferId];
              return cur
                ? {
                    ...prev,
                    [transferId]: {
                      ...cur,
                      status: 'error',
                      error: err instanceof Error ? err.message : 'Assembly failed',
                    },
                  }
                : prev;
            });
          }
          break;
        }
        case 'file:pause':
        case 'file:resume': {
          const { transferId } = payload.data as { transferId: string };
          const ctrl = transferControlRef.current.get(transferId);
          if (ctrl) {
            ctrl.paused = payload.kind === 'file:pause';
            setTransfers((prev) => {
              const cur = prev[transferId];
              return cur
                ? {
                    ...prev,
                    [transferId]: {
                      ...cur,
                      paused: ctrl.paused,
                      status: ctrl.paused ? 'paused' : 'active',
                    },
                  }
                : prev;
            });
          }
          break;
        }
      }
    },
    [appendMessage, pushToast, sendEncryptedPayloadToPeer],
  );

  const handleRatchetWire = useCallback(
    async (fromPeerId: string, envelope: RatchetEnvelope) => {
      try {
        const session = await ensureRatchet(fromPeerId);
        if (!session) return;
        const { text, session: nextSession } = await ratchetDecryptText(
          session,
          envelope,
        );
        ratchetsRef.current[fromPeerId] = nextSession;
        schedulePersist();
        const payload = JSON.parse(text) as DecryptedChatPayload;
        await handleDecryptedPayload(fromPeerId, payload);
      } catch (err) {
        console.warn('Failed to decrypt ratchet envelope from', fromPeerId, err);
      }
    },
    [ensureRatchet, handleDecryptedPayload, schedulePersist],
  );

  const handleIncomingBinaryFrame = useCallback(async (raw: ArrayBuffer) => {
    // Peek transferId from the unencrypted 4-byte len + JSON meta prefix to pick the right assembler.
    if (raw.byteLength < 8) return;
    const view = new Uint8Array(raw);
    const metaLen = new DataView(raw, 0, 4).getUint32(0, false);
    if (4 + metaLen >= raw.byteLength) return;
    let transferId = '';
    try {
      const metaJson = new TextDecoder().decode(view.subarray(4, 4 + metaLen));
      const parsed = JSON.parse(metaJson) as { transferId?: string };
      transferId = parsed.transferId ?? '';
    } catch {
      return;
    }
    const assembler = incomingAssemblersRef.current.get(transferId);
    if (!assembler) return;
    try {
      await receiveAndDecryptBinaryFrame(assembler, raw);
      setTransfers((prev) => {
        const cur = prev[transferId];
        if (!cur) return prev;
        return {
          ...prev,
          [transferId]: {
            ...cur,
            transferredBytes: Math.min(assembler.receivedBytes, cur.totalBytes),
          },
        };
      });
    } catch (err) {
      console.warn('Rejected tampered binary chunk frame:', err);
    }
  }, []);

  const upsertPeerIdentity = useCallback((p: SignalingPeer | PublicIdentity, online: boolean) => {
    if (p.peerId === identityRef.current?.peerId) return;
    setPeers((prev) => {
      const existing = prev[p.peerId];
      const pub: PublicIdentity = {
        peerId: p.peerId,
        displayName: p.displayName,
        deviceId: p.deviceId,
        signPublicKey: p.signPublicKey,
        dhPublicKey: p.dhPublicKey,
        createdAt: p.createdAt,
      };
      if (existing) {
        return {
          ...prev,
          [p.peerId]: { ...existing, identity: pub, online, lastSeenAt: Date.now() },
        };
      }
      return {
        ...prev,
        [p.peerId]: {
          identity: pub,
          online,
          verified: false,
          lastSeenAt: Date.now(),
          streakCount: 0,
          streakLastDay: null,
          myLastSentDay: null,
          peerLastSentDay: null,
          autoDeleteTimer: 'off',
        },
      };
    });
  }, []);

  const connectNetwork = useCallback(
    (id: IdentityKeyPair, net: NetworkSettings) => {
      signalingRef.current?.disconnect();
      transportRef.current?.destroy();

      const signaling = new SignalingClient({
        onStatusChange: (status) => setSignalingStatus(status),
        onMessage: (msg: ServerToClientMessage) => {
          switch (msg.type) {
            case 'welcome': {
              setVoiceChannels(msg.voiceChannels);
              for (const peer of msg.peers) {
                if (peer.peerId === id.peerId) continue;
                upsertPeerIdentity(peer, true);
                if (id.peerId > peer.peerId) {
                  void transportRef.current?.ensurePeerConnection(peer.peerId, true);
                }
              }
              break;
            }
            case 'peer:joined': {
              if (msg.peer.peerId === id.peerId) break;
              upsertPeerIdentity(msg.peer, true);
              pushToast(`${msg.peer.displayName} is online`, 'info');
              if (id.peerId > msg.peer.peerId) {
                void transportRef.current?.ensurePeerConnection(msg.peer.peerId, true);
              }
              break;
            }
            case 'peer:left': {
              setPeers((prev) => {
                const p = prev[msg.peerId];
                if (!p) return prev;
                return { ...prev, [msg.peerId]: { ...p, online: false, lastSeenAt: Date.now() } };
              });
              transportRef.current?.closePeer(msg.peerId);
              break;
            }
            case 'vc:list': {
              setVoiceChannels(msg.voiceChannels);
              break;
            }
            case 'call:incoming': {
              upsertPeerIdentity(msg.fromPeer, true);
              setIncomingCall({
                callId: msg.callId,
                fromPeer: {
                  peerId: msg.fromPeer.peerId,
                  displayName: msg.fromPeer.displayName,
                  deviceId: msg.fromPeer.deviceId,
                  signPublicKey: msg.fromPeer.signPublicKey,
                  dhPublicKey: msg.fromPeer.dhPublicKey,
                  createdAt: msg.fromPeer.createdAt,
                },
                video: msg.video,
                channelId: msg.channelId,
                target: msg.target,
                receivedAt: Date.now(),
              });
              sounds.startRingtone();
              void sendNativeNotification(
                `Incoming ${msg.video ? 'Video' : 'Voice'} Call`,
                `${msg.fromPeer.displayName} is calling you on VeilComm`,
              );
              break;
            }
            case 'call:accepted': {
              pushToast('Call accepted — connecting media…', 'success');
              void transportRef.current?.ensurePeerConnection(msg.fromPeerId, true);
              break;
            }
            case 'call:declined': {
              pushToast('Call declined', 'info');
              if (activeCallRef.current?.mode === 'direct') {
                leaveCallInternal();
              }
              break;
            }
            case 'call:cancelled': {
              sounds.stopRingtone();
              setIncomingCall((cur) => (cur?.callId === msg.callId ? null : cur));
              break;
            }
            case 'rtc:signal': {
              void transportRef.current?.handleSignal(
                msg.fromPeerId,
                msg.purpose,
                msg.data as MediaSignalPayload,
              );
              break;
            }
            case 'e2ee:relay': {
              void handleRatchetWire(msg.fromPeerId, msg.envelope as RatchetEnvelope);
              break;
            }
          }
        },
      });

      const transport = new P2PMeshTransport(
        id.peerId,
        net,
        (toPeerId, purpose, data) => {
          signaling.sendRtcSignal(toPeerId, purpose, data);
        },
        {
          onRemoteStream: (peerId, stream) => {
            setRemoteStreams((prev) => ({ ...prev, [peerId]: stream }));
          },
          onRemoteStreamRemoved: (peerId) => {
            setRemoteStreams((prev) => {
              if (!(peerId in prev)) return prev;
              const next = { ...prev };
              delete next[peerId];
              return next;
            });
          },
          onDataChannelOpen: (peerId) => {
            // Request active 24h stories over encrypted P2P DataChannel on connect.
            void sendEncryptedPayloadToPeer(peerId, { kind: 'story:sync-req', data: {} });
          },
          onDataChannelClose: () => {},
          onDataMessage: (peerId, payload) => {
            if (typeof payload === 'string') {
              try {
                const parsed = JSON.parse(payload) as { t?: string; envelope?: RatchetEnvelope };
                if (parsed.t === 'veil-ratchet' && parsed.envelope) {
                  void handleRatchetWire(peerId, parsed.envelope);
                }
              } catch {
                // ignore malformed frame
              }
            } else {
              void handleIncomingBinaryFrame(payload);
            }
          },
          onTelemetry: (rows) => {
            const map: Record<string, ConnectionTelemetry> = {};
            for (const row of rows) map[row.peerId] = row;
            setTelemetry(map);
          },
          onLocalSpeaking: (speaking) => {
            setLocalSpeaking(speaking);
          },
        },
      );

      signalingRef.current = signaling;
      transportRef.current = transport;
      signaling.connect(
        net.signalingUrl,
        net.roomId,
        toPublicIdentity(id),
        net.accessPasscode,
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [handleIncomingBinaryFrame, handleRatchetWire, pushToast, sendEncryptedPayloadToPeer, upsertPeerIdentity],
  );

  const leaveCallInternal = useCallback(() => {
    const call = activeCallRef.current;
    if (call?.mode === 'vc' && call.channelId) {
      signalingRef.current?.send({ type: 'vc:leave', channelId: call.channelId });
    }
    screenTrackRef.current?.stop();
    screenTrackRef.current = null;
    cameraTrackBackupRef.current?.stop();
    cameraTrackBackupRef.current = null;
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) track.stop();
    }
    setLocalStream(null);
    setActiveCall(null);
    transportRef.current?.closeAllMedia();
    sounds.playLeaveVc();
  }, []);

  // Periodic sweeper: auto-delete expired messages, 24h expired stories, & scheduled local sends
  useEffect(() => {
    if (!unlocked) return;
    const interval = window.setInterval(() => {
      const now = Date.now();
      // Purge expired messages
      setMessages((prev) => {
        let changed = false;
        const next: Record<string, ChatMessage[]> = {};
        for (const [chatId, list] of Object.entries(prev)) {
          const filtered = list.filter((m) => {
            if (m.expiresAt && m.expiresAt <= now) {
              changed = true;
              return false;
            }
            return true;
          });
          next[chatId] = filtered;
        }
        return changed ? next : prev;
      });
      // Purge expired 24h stories
      setStories((prev) => {
        const filtered = prev.filter((s) => s.expiresAt > now);
        return filtered.length === prev.length ? prev : filtered;
      });
      // Fire due scheduled messages
      const due: Array<{ chatId: string; msg: ChatMessage }> = [];
      for (const [chatId, list] of Object.entries(stateRef.current.messages)) {
        for (const m of list) {
          if (m.status === 'scheduled' && m.scheduledFor && m.scheduledFor <= now) {
            due.push({ chatId, msg: m });
          }
        }
      }
      if (due.length > 0) {
        for (const { chatId, msg } of due) {
          const sentMsg: ChatMessage = {
            ...msg,
            status: 'sent',
            createdAt: now,
            scheduledFor: undefined,
          };
          const targets = getChatTargets(chatId, peersRef.current);
          void sendEncryptedPayloadToTargets(targets, { kind: 'chat:msg', data: sentMsg }).then(
            (transport) => {
              setMessages((prev) => ({
                ...prev,
                [chatId]: (prev[chatId] ?? []).map((m) =>
                  m.id === msg.id ? { ...sentMsg, transport } : m,
                ),
              }));
            },
          );
        }
      }
    }, 3000);
    return () => window.clearInterval(interval);
  }, [unlocked, sendEncryptedPayloadToTargets]);

  useEffect(() => {
    return () => {
      sounds.stopRingtone();
      signalingRef.current?.disconnect();
      transportRef.current?.destroy();
    };
  }, []);

  const setupNewVault = useCallback(
    async (
      displayName: string,
      passphrase: string,
      inviteInput?: string,
      accessPasscode?: string,
    ) => {
      setBusy(true);
      setAuthError(null);
      try {
        const { vault, media } = await createUnlockedVault(profile, passphrase);
        const newId = await generateIdentity(displayName);
        let net = getDefaultNetworkSettings();
        if (accessPasscode?.trim()) {
          net = { ...net, accessPasscode: accessPasscode.trim() };
        }

        if (inviteInput?.trim()) {
          const invite = decodeInviteInput(inviteInput.trim());
          const check = await verifySignedInvite(invite);
          if (!check.valid) {
            throw new Error(check.reason ?? 'Invalid invite');
          }
          net = { ...net, roomId: invite.roomId, roomName: invite.roomName };
          setPeers({
            [invite.inviter.peerId]: {
              identity: invite.inviter,
              online: false,
              verified: false,
              lastSeenAt: Date.now(),
              streakCount: 0,
              streakLastDay: null,
              myLastSentDay: null,
              peerLastSentDay: null,
              autoDeleteTimer: 'off',
            },
          });
        }

        vaultRef.current = vault;
        mediaStoreRef.current = media;
        setIdentity(newId);
        setNetwork(net);
        setVaultExists(true);
        setUnlocked(true);
        setPendingInviteUrl(null);
        if (typeof window !== 'undefined' && window.location.hash.includes('#invite=')) {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        }
        connectNetwork(newId, net);
        pushToast('Encrypted Argon2id vault created!', 'success');
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Failed to create vault');
      } finally {
        setBusy(false);
      }
    },
    [connectNetwork, profile, pushToast],
  );

  const unlockVault = useCallback(
    async (passphrase: string) => {
      setBusy(true);
      setAuthError(null);
      try {
        const res = await unlockExistingVault(profile, passphrase);
        if (!res) {
          setAuthError('Incorrect passphrase — vault stayed locked.');
          return;
        }
        vaultRef.current = res.vault;
        mediaStoreRef.current = res.media;
        const snapshot = await res.vault.get<VaultStateSnapshot>('snapshot');
        if (!snapshot) {
          const freshId = await generateIdentity('Me');
          const net = getDefaultNetworkSettings();
          setIdentity(freshId);
          setNetwork(net);
          setUnlocked(true);
          connectNetwork(freshId, net);
          return;
        }
        ratchetsRef.current = snapshot.ratchets ?? {};
        setIdentity(snapshot.identity);
        setPeers(
          Object.fromEntries(
            Object.entries(snapshot.peers ?? {}).map(([k, v]) => [k, { ...v, online: false }]),
          ),
        );
        setTextChannels(
          snapshot.textChannels?.length ? snapshot.textChannels : DEFAULT_TEXT_CHANNELS,
        );
        setMessages(snapshot.messages ?? {});
        setStories((snapshot.stories ?? []).filter((s) => s.expiresAt > Date.now()));
        setGallery(snapshot.gallery ?? []);
        setStickers(snapshot.stickers ?? []);
        setUnread(snapshot.unread ?? {});
        const mergedNet: NetworkSettings = {
          ...getDefaultNetworkSettings(),
          ...(snapshot.network ?? {}),
        };
        setNetwork(mergedNet);
        setUnlocked(true);
        connectNetwork(snapshot.identity, mergedNet);
        pushToast('Vault unlocked', 'success');
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Failed to unlock vault');
      } finally {
        setBusy(false);
      }
    },
    [connectNetwork, profile, pushToast],
  );

  const lockVault = useCallback(() => {
    leaveCallInternal();
    signalingRef.current?.disconnect();
    transportRef.current?.destroy();
    vaultRef.current = null;
    mediaStoreRef.current = null;
    ratchetsRef.current = {};
    setUnlocked(false);
    setIdentity(null);
    setSignalingStatus('closed');
  }, [leaveCallInternal]);

  const resetVault = useCallback(() => {
    lockVault();
    clearVaultProfile(profile);
    setVaultExists(false);
    setPeers({});
    setMessages({});
    setStories([]);
    setGallery([]);
    setStickers([]);
    setUnread({});
    pushToast('Local vault wiped', 'info');
  }, [lockVault, profile, pushToast]);

  const setActiveChatId = useCallback((chatId: string) => {
    setActiveChatIdState(chatId);
    setUnread((prev) => {
      if (!prev[chatId]) return prev;
      const next = { ...prev };
      delete next[chatId];
      return next;
    });
  }, []);

  const createTextChannel = useCallback((name: string) => {
    const slug =
      name
        .trim()
        .toLowerCase()
        .replace(/^#+/, '')
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 28) || 'channel';
    setTextChannels((prev) => {
      if (prev.some((c) => c.id === slug)) return prev;
      return [...prev, { id: slug, name: slug, description: 'Custom E2EE channel', autoDeleteTimer: 'off' }];
    });
    setActiveChatId(`channel:${slug}`);
  }, [setActiveChatId]);

  const createVoiceChannel = useCallback((name: string) => {
    if (!name.trim()) return;
    signalingRef.current?.send({ type: 'vc:create', name: name.trim() });
    pushToast(`Created voice channel #${name.trim()}`, 'success');
  }, [pushToast]);

  const getChatTimer = useCallback((chatId: string): AutoDeleteTimer => {
    if (chatId.startsWith('dm:')) {
      return peersRef.current[chatId.slice(3)]?.autoDeleteTimer ?? 'off';
    }
    if (chatId.startsWith('channel:')) {
      const slug = chatId.slice(8);
      return stateRef.current.textChannels.find((c) => c.id === slug)?.autoDeleteTimer ?? 'off';
    }
    return 'off';
  }, []);

  const sendTextMessage = useCallback(
    async ({
      chatId,
      text,
      replyToId,
      silent,
      scheduledFor,
    }: {
      chatId: string;
      text: string;
      replyToId?: string;
      silent?: boolean;
      scheduledFor?: number;
    }) => {
      const id = identityRef.current;
      if (!id || !text.trim()) return;
      const timer = getChatTimer(chatId);
      const expiryMs = autoDeleteMs(timer);
      const isScheduled = Boolean(scheduledFor && scheduledFor > Date.now());
      const msg: ChatMessage = {
        id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        chatId,
        senderPeerId: id.peerId,
        senderName: id.displayName,
        text,
        createdAt: Date.now(),
        replyToId,
        silent,
        scheduledFor: isScheduled ? scheduledFor : undefined,
        reactions: {},
        autoDeleteTimer: timer,
        expiresAt: !isScheduled && expiryMs ? Date.now() + expiryMs : undefined,
        status: isScheduled ? 'scheduled' : chatId === 'saved' ? 'sent' : 'sending',
        transport: chatId === 'saved' ? 'local' : undefined,
      };
      appendMessage(chatId, msg);

      if (chatId === 'saved') return;
      if (isScheduled) {
        pushToast(`Scheduled for ${new Date(scheduledFor!).toLocaleTimeString()}`, 'info');
        return;
      }

      const targets = getChatTargets(chatId, peersRef.current);
      const transport = await sendEncryptedPayloadToTargets(targets, {
        kind: 'chat:msg',
        data: msg,
      });
      setMessages((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] ?? []).map((m) =>
          m.id === msg.id ? { ...m, status: 'sent', transport } : m,
        ),
      }));
      if (chatId.startsWith('dm:')) {
        const peerId = chatId.slice(3);
        setPeers((prev) => {
          const p = prev[peerId];
          if (!p) return prev;
          return { ...prev, [peerId]: updatePeerStreak(p, 'sent', msg.createdAt) };
        });
      }
    },
    [appendMessage, getChatTimer, pushToast, sendEncryptedPayloadToTargets],
  );

  const editMessage = useCallback(
    async (chatId: string, msgId: string, newText: string) => {
      const editedAt = Date.now();
      setMessages((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] ?? []).map((m) =>
          m.id === msgId ? { ...m, text: newText, editedAt } : m,
        ),
      }));
      const targets = getChatTargets(chatId, peersRef.current);
      await sendEncryptedPayloadToTargets(targets, {
        kind: 'chat:edit',
        data: { chatId, msgId, newText, editedAt },
      });
    },
    [sendEncryptedPayloadToTargets],
  );

  const deleteMessageForEveryone = useCallback(
    async (chatId: string, msgId: string) => {
      setMessages((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] ?? []).map((m) =>
          m.id === msgId
            ? { ...m, text: 'Message deleted', deletedForEveryone: true, attachment: undefined, poll: undefined }
            : m,
        ),
      }));
      const targets = getChatTargets(chatId, peersRef.current);
      await sendEncryptedPayloadToTargets(targets, {
        kind: 'chat:delete',
        data: { chatId, msgId },
      });
    },
    [sendEncryptedPayloadToTargets],
  );

  const toggleReaction = useCallback(
    async (chatId: string, msgId: string, emoji: string) => {
      const selfId = identityRef.current?.peerId;
      if (!selfId) return;
      setMessages((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] ?? []).map((m) => {
          if (m.id !== msgId) return m;
          const set = new Set(m.reactions[emoji] ?? []);
          if (set.has(selfId)) set.delete(selfId);
          else set.add(selfId);
          return { ...m, reactions: { ...m.reactions, [emoji]: Array.from(set) } };
        }),
      }));
      const targets = getChatTargets(chatId, peersRef.current);
      await sendEncryptedPayloadToTargets(targets, {
        kind: 'chat:react',
        data: { chatId, msgId, emoji },
      });
    },
    [sendEncryptedPayloadToTargets],
  );

  const togglePin = useCallback(
    async (chatId: string, msgId: string) => {
      let nextPinned = true;
      setMessages((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] ?? []).map((m) => {
          if (m.id !== msgId) return m;
          nextPinned = !m.pinned;
          return { ...m, pinned: nextPinned };
        }),
      }));
      const targets = getChatTargets(chatId, peersRef.current);
      await sendEncryptedPayloadToTargets(targets, {
        kind: 'chat:pin',
        data: { chatId, msgId, pinned: nextPinned },
      });
    },
    [sendEncryptedPayloadToTargets],
  );

  const createPoll = useCallback(
    async (chatId: string, poll: PollData) => {
      const id = identityRef.current;
      if (!id) return;
      const msg: ChatMessage = {
        id: `poll-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        chatId,
        senderPeerId: id.peerId,
        senderName: id.displayName,
        text: '',
        createdAt: Date.now(),
        reactions: {},
        poll,
        status: 'sent',
        transport: chatId === 'saved' ? 'local' : 'p2p-dc',
      };
      appendMessage(chatId, msg);
      const targets = getChatTargets(chatId, peersRef.current);
      const transport = await sendEncryptedPayloadToTargets(targets, {
        kind: 'chat:msg',
        data: msg,
      });
      setMessages((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] ?? []).map((m) =>
          m.id === msg.id ? { ...m, transport } : m,
        ),
      }));
    },
    [appendMessage, sendEncryptedPayloadToTargets],
  );

  const votePoll = useCallback(
    async (chatId: string, msgId: string, optionId: string) => {
      const selfId = identityRef.current?.peerId;
      if (!selfId) return;
      setMessages((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] ?? []).map((m) => {
          if (m.id !== msgId || !m.poll) return m;
          const options = m.poll.options.map((opt) => {
            const votes = new Set(opt.votes);
            if (opt.id === optionId) {
              if (votes.has(selfId)) votes.delete(selfId);
              else votes.add(selfId);
            } else if (!m.poll?.multiChoice) {
              votes.delete(selfId);
            }
            return { ...opt, votes: Array.from(votes) };
          });
          return { ...m, poll: { ...m.poll, options } };
        }),
      }));
      const targets = getChatTargets(chatId, peersRef.current);
      await sendEncryptedPayloadToTargets(targets, {
        kind: 'chat:poll-vote',
        data: { chatId, msgId, optionId },
      });
    },
    [sendEncryptedPayloadToTargets],
  );

  const setChatAutoDelete = useCallback(
    async (chatId: string, timer: AutoDeleteTimer) => {
      if (chatId.startsWith('dm:')) {
        const peerId = chatId.slice(3);
        setPeers((prev) => {
          const p = prev[peerId];
          if (!p) return prev;
          return { ...prev, [peerId]: { ...p, autoDeleteTimer: timer } };
        });
      } else if (chatId.startsWith('channel:')) {
        const slug = chatId.slice(8);
        setTextChannels((prev) =>
          prev.map((c) => (c.id === slug ? { ...c, autoDeleteTimer: timer } : c)),
        );
      }
      const targets = getChatTargets(chatId, peersRef.current);
      await sendEncryptedPayloadToTargets(targets, {
        kind: 'chat:autodelete',
        data: { chatId, timer },
      });
      pushToast(`Auto-delete set to: ${timer}`, 'info');
    },
    [pushToast, sendEncryptedPayloadToTargets],
  );

  const markMessageViewed = useCallback(
    async (chatId: string, msgId: string, markReplayed = false) => {
      setMessages((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] ?? []).map((m) => {
          if (m.id !== msgId) return m;
          const shouldPurgeNow =
            m.autoDeleteTimer === 'after-view' ||
            (m.attachment?.snapMode === 'view-once' && (m.attachment.viewedByMe || !markReplayed));
          if (markReplayed && m.attachment) {
            return {
              ...m,
              attachment: { ...m.attachment, replayedByMe: true },
            };
          }
          if (m.attachment?.snapMode === 'view-once') {
            return {
              ...m,
              viewedAt: Date.now(),
              attachment: { ...m.attachment, viewedByMe: true },
              ...(shouldPurgeNow && !markReplayed ? {} : {}),
            };
          }
          return {
            ...m,
            viewedAt: Date.now(),
            expiresAt: m.autoDeleteTimer === 'after-view' ? Date.now() + 5000 : m.expiresAt,
          };
        }),
      }));
      const targets = getChatTargets(chatId, peersRef.current);
      await sendEncryptedPayloadToTargets(targets, {
        kind: 'chat:viewed',
        data: { chatId, msgId },
      });
    },
    [sendEncryptedPayloadToTargets],
  );

  const saveToLocalGallery = useCallback(
    async ({
      blob,
      fileName,
      kind,
      durationSec,
      caption,
      existingMediaId,
    }: {
      blob: Blob;
      fileName: string;
      kind: 'photo' | 'video';
      durationSec?: number;
      caption?: string;
      existingMediaId?: string;
    }): Promise<SavedGalleryItem | null> => {
      const store = mediaStoreRef.current;
      if (!store) return null;
      const mediaId = existingMediaId ?? `gal-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      if (!existingMediaId) {
        await store.saveWholeBlob(mediaId, blob, fileName);
      }
      const item: SavedGalleryItem = {
        id: `gi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        mediaId,
        fileName,
        mimeType: blob.type || (kind === 'photo' ? 'image/png' : 'video/webm'),
        kind,
        sizeBytes: blob.size,
        durationSec,
        createdAt: Date.now(),
        caption,
      };
      setGallery((prev) => [item, ...prev]);
      pushToast(`Saved ${kind} to encrypted Local Gallery`, 'success');
      return item;
    },
    [pushToast],
  );

  const deleteGalleryItem = useCallback(async (id: string) => {
    const item = stateRef.current.gallery.find((g) => g.id === id);
    if (item && mediaStoreRef.current) {
      await mediaStoreRef.current.deleteMedia(item.mediaId);
    }
    setGallery((prev) => prev.filter((g) => g.id !== id));
  }, []);

  const exportMediaToDevice = useCallback(
    async (mediaId: string, fileName: string) => {
      const blob = await mediaStoreRef.current?.readAsBlob(mediaId);
      if (!blob) {
        pushToast('Media not available locally', 'error');
        return;
      }
      const res = await saveBlobToDevice(blob, fileName);
      if (res.saved) {
        pushToast(`Saved ${fileName} to device (${res.method})`, 'success');
      }
    },
    [pushToast],
  );

  const loadMediaBlob = useCallback(async (mediaId: string): Promise<Blob | null> => {
    return (await mediaStoreRef.current?.readAsBlob(mediaId)) ?? null;
  }, []);

  const sendMediaFile = useCallback(
    async ({
      chatId,
      blob,
      fileName,
      kind,
      caption,
      durationSec,
      spoiler,
      snapMode,
      waveform,
      saveToGallery,
    }: {
      chatId: string;
      blob: Blob;
      fileName: string;
      kind: 'file' | 'image' | 'video' | 'voice' | 'video-note' | 'sticker';
      caption?: string;
      durationSec?: number;
      spoiler?: boolean;
      snapMode?: SnapMode;
      waveform?: number[];
      saveToGallery?: boolean;
    }) => {
      const id = identityRef.current;
      if (!id) return;

      const messageId = `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const offer = await createFileOffer(chatId, blob, fileName, kind, id.displayName, messageId, {
        durationSec,
        spoiler,
        snapMode: snapMode ?? 'normal',
        waveform,
      });
      const localMediaId = `tx-${offer.transferId}`;
      if (mediaStoreRef.current) {
        await mediaStoreRef.current.saveWholeBlob(localMediaId, blob, fileName);
      }
      if (saveToGallery && (kind === 'image' || kind === 'video')) {
        await saveToLocalGallery({
          blob,
          fileName,
          kind: kind === 'image' ? 'photo' : 'video',
          durationSec,
          caption,
          existingMediaId: localMediaId,
        });
      }

      const msg: ChatMessage = {
        id: messageId,
        chatId,
        senderPeerId: id.peerId,
        senderName: id.displayName,
        text: caption ?? '',
        createdAt: Date.now(),
        reactions: {},
        status: chatId === 'saved' ? 'sent' : 'sending',
        transport: chatId === 'saved' ? 'local' : 'p2p-dc',
        attachment: {
          id: offer.transferId,
          transferId: offer.transferId,
          fileName,
          mimeType: offer.mimeType,
          sizeBytes: offer.totalBytes,
          sha256: '',
          kind,
          durationSec,
          spoiler,
          snapMode: snapMode ?? 'normal',
          waveform,
          localMediaId,
        },
      };
      appendMessage(chatId, msg);

      const targets = getChatTargets(chatId, peersRef.current);
      const openTargets = targets.filter((pid) =>
        transportRef.current?.isDataChannelOpen(pid),
      );
      if (openTargets.length === 0) {
        setMessages((prev) => ({
          ...prev,
          [chatId]: (prev[chatId] ?? []).map((m) =>
            m.id === messageId ? { ...m, status: 'sent', transport: 'local' } : m,
          ),
        }));
        if (chatId !== 'saved') {
          pushToast(
            'Saved locally. Open a peer connection to stream P2P file directly.',
            'info',
          );
        }
        return;
      }

      const ctrl = { paused: false, cancelled: false };
      transferControlRef.current.set(offer.transferId, ctrl);
      setTransfers((prev) => ({
        ...prev,
        [offer.transferId]: {
          transferId: offer.transferId,
          chatId,
          fileName,
          mimeType: offer.mimeType,
          totalBytes: offer.totalBytes,
          transferredBytes: 0,
          direction: 'send',
          paused: false,
          status: 'active',
        },
      }));

      await sendEncryptedPayloadToTargets(openTargets, { kind: 'file:offer', data: offer });

      for (const peerId of openTargets) {
        const res = await sendEncryptedFileChunks({
          offer,
          blob,
          sendFrame: (frame) => transportRef.current?.sendData(peerId, frame) ?? false,
          waitForDrain: (max) =>
            transportRef.current?.waitForBufferDrain(peerId, max) ?? Promise.resolve(),
          getBufferedAmount: () => transportRef.current?.getBufferedAmount(peerId) ?? 0,
          isPaused: () => ctrl.paused,
          isCancelled: () => ctrl.cancelled,
          onProgress: (sentBytes) => {
            setTransfers((prev) => {
              const cur = prev[offer.transferId];
              return cur ? { ...prev, [offer.transferId]: { ...cur, transferredBytes: sentBytes } } : prev;
            });
          },
        });
        if (res.completed) {
          await sendEncryptedPayloadToPeer(peerId, {
            kind: 'file:complete',
            data: { transferId: offer.transferId, sha256: res.sha256 },
          });
          setTransfers((prev) => {
            const cur = prev[offer.transferId];
            return cur
              ? { ...prev, [offer.transferId]: { ...cur, status: 'done', sha256: res.sha256 } }
              : prev;
          });
          setMessages((prev) => ({
            ...prev,
            [chatId]: (prev[chatId] ?? []).map((m) =>
              m.id === messageId
                ? {
                    ...m,
                    status: 'sent',
                    attachment: m.attachment ? { ...m.attachment, sha256: res.sha256 } : undefined,
                  }
                : m,
            ),
          }));
        }
      }
      transferControlRef.current.delete(offer.transferId);
      if (chatId.startsWith('dm:')) {
        const peerId = chatId.slice(3);
        setPeers((prev) => {
          const p = prev[peerId];
          if (!p) return prev;
          return { ...prev, [peerId]: updatePeerStreak(p, 'sent') };
        });
      }
    },
    [
      appendMessage,
      pushToast,
      saveToLocalGallery,
      sendEncryptedPayloadToPeer,
      sendEncryptedPayloadToTargets,
    ],
  );

  const toggleTransferPause = useCallback(
    (transferId: string) => {
      const ctrl = transferControlRef.current.get(transferId);
      if (!ctrl) return;
      ctrl.paused = !ctrl.paused;
      const cur = transfers[transferId];
      setTransfers((prev) => {
        const t = prev[transferId];
        return t
          ? {
              ...prev,
              [transferId]: {
                ...t,
                paused: ctrl.paused,
                status: ctrl.paused ? 'paused' : 'active',
              },
            }
          : prev;
      });
      if (cur) {
        const targets = getChatTargets(cur.chatId, peersRef.current);
        void sendEncryptedPayloadToTargets(targets, {
          kind: ctrl.paused ? 'file:pause' : 'file:resume',
          data: { transferId },
        });
      }
    },
    [sendEncryptedPayloadToTargets, transfers],
  );

  const cancelTransfer = useCallback((transferId: string) => {
    const ctrl = transferControlRef.current.get(transferId);
    if (ctrl) ctrl.cancelled = true;
    setTransfers((prev) => {
      const next = { ...prev };
      delete next[transferId];
      return next;
    });
  }, []);

  const postStory = useCallback(
    async ({
      kind,
      text,
      bgColor,
      blob,
      fileName,
    }: {
      kind: 'text' | 'image' | 'video';
      text?: string;
      bgColor?: string;
      blob?: Blob;
      fileName?: string;
    }) => {
      const id = identityRef.current;
      if (!id) return;
      const now = Date.now();
      let mediaId: string | undefined;
      let dataUrl: string | undefined;
      if (blob && mediaStoreRef.current) {
        mediaId = `story-${now}-${Math.random().toString(36).slice(2, 6)}`;
        await mediaStoreRef.current.saveWholeBlob(
          mediaId,
          blob,
          fileName ?? `story.${kind === 'image' ? 'png' : 'webm'}`,
        );
        // Inline compact preview (images <= 900 KiB or short clips) for instant P2P story sync
        if (blob.size <= 900 * 1024) {
          dataUrl = await fileToDataUrl(blob);
        }
      }
      const story: StoryItem = {
        id: `st-${now}-${Math.random().toString(36).slice(2, 7)}`,
        authorPeerId: id.peerId,
        authorName: id.displayName,
        kind,
        text,
        bgColor: bgColor ?? 'linear-gradient(135deg, #4f46e5, #0891b2)',
        mediaId,
        mimeType: blob?.type,
        dataUrl,
        createdAt: now,
        expiresAt: now + 24 * 60 * 60 * 1000,
        viewers: [],
      };
      setStories((prev) => [story, ...prev]);
      const targets = Object.keys(peersRef.current);
      await sendEncryptedPayloadToTargets(targets, { kind: 'story:post', data: story });
      pushToast('24h Story posted & synced P2P', 'success');
    },
    [pushToast, sendEncryptedPayloadToTargets],
  );

  const markStoryViewed = useCallback(
    async (storyId: string) => {
      const id = identityRef.current;
      if (!id) return;
      const story = stateRef.current.stories.find((s) => s.id === storyId);
      if (!story || story.authorPeerId === id.peerId) return;
      const viewedAt = Date.now();
      setStories((prev) =>
        prev.map((s) => {
          if (s.id !== storyId) return s;
          if (s.viewers.some((v) => v.peerId === id.peerId)) return s;
          return {
            ...s,
            viewers: [...s.viewers, { peerId: id.peerId, name: id.displayName, viewedAt }],
          };
        }),
      );
      await sendEncryptedPayloadToPeer(story.authorPeerId, {
        kind: 'story:view',
        data: { storyId, viewerName: id.displayName, viewedAt },
      });
    },
    [sendEncryptedPayloadToPeer],
  );

  const addCustomSticker = useCallback(
    async (file: File, packName = 'Custom') => {
      const dataUrl = await fileToDataUrl(file);
      const sticker: CustomSticker = {
        id: `stk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        packName,
        name: file.name.replace(/\.[^.]+$/, ''),
        mimeType: file.type || 'image/webp',
        dataUrl,
        createdAt: Date.now(),
      };
      setStickers((prev) => [sticker, ...prev]);
      pushToast(`Added sticker "${sticker.name}"`, 'success');
    },
    [pushToast],
  );

  const deleteCustomSticker = useCallback((id: string) => {
    setStickers((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const acquireMedia = useCallback(async (withVideo: boolean): Promise<MediaStream | null> => {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: withVideo
          ? { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
          : false,
      });
    } catch {
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      } catch {
        pushToast('Mic/camera permission denied — joined listen-only', 'error');
        return null;
      }
    }
  }, [pushToast]);

  const joinVoiceChannel = useCallback(
    async (channelId: string, withVideo = false) => {
      const stream = await acquireMedia(withVideo);
      setLocalStream(stream);
      await transportRef.current?.attachLocalMedia(stream);
      const ch = voiceChannels.find((c) => c.id === channelId);
      setActiveCall({
        mode: 'vc',
        channelId,
        channelName: ch?.name ?? channelId,
        video: withVideo,
        muted: false,
        deafened: false,
        screenSharing: false,
        startedAt: Date.now(),
      });
      signalingRef.current?.send({ type: 'vc:join', channelId });
      signalingRef.current?.send({
        type: 'vc:state',
        channelId,
        muted: false,
        deafened: false,
        videoOn: withVideo,
        screenSharing: false,
      });
      // Renegotiate with all members currently inside this VC or online peers
      for (const peerId of Object.keys(peersRef.current)) {
        if (peersRef.current[peerId]?.online) {
          void transportRef.current?.ensurePeerConnection(peerId, true);
        }
      }
      sounds.playJoinVc();
    },
    [acquireMedia, voiceChannels],
  );

  const syncVcState = useCallback((next: ActiveCallSession) => {
    if (next.mode === 'vc' && next.channelId) {
      signalingRef.current?.send({
        type: 'vc:state',
        channelId: next.channelId,
        muted: next.muted,
        deafened: next.deafened,
        videoOn: next.video,
        screenSharing: next.screenSharing,
      });
    }
  }, []);

  const toggleMute = useCallback(() => {
    setActiveCall((prev) => {
      if (!prev) return prev;
      const muted = !prev.muted;
      localStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = !muted;
      });
      sounds.playMuteToggle(muted);
      const next = { ...prev, muted };
      syncVcState(next);
      return next;
    });
  }, [syncVcState]);

  const toggleDeafen = useCallback(() => {
    setActiveCall((prev) => {
      if (!prev) return prev;
      const deafened = !prev.deafened;
      const muted = deafened ? true : prev.muted;
      localStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = !muted;
      });
      const next = { ...prev, deafened, muted };
      syncVcState(next);
      return next;
    });
  }, [syncVcState]);

  const toggleCamera = useCallback(async () => {
    const call = activeCallRef.current;
    if (!call) return;
    const stream = localStreamRef.current ?? new MediaStream();
    const existing = stream.getVideoTracks()[0];
    if (call.video && existing) {
      existing.stop();
      stream.removeTrack(existing);
      await transportRef.current?.replaceVideoTrack(null);
      const next = { ...call, video: false };
      setActiveCall(next);
      setLocalStream(new MediaStream(stream.getTracks()));
      syncVcState(next);
    } else {
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        const camTrack = camStream.getVideoTracks()[0];
        if (!camTrack) return;
        stream.addTrack(camTrack);
        const rebuilt = new MediaStream(stream.getTracks());
        setLocalStream(rebuilt);
        await transportRef.current?.attachLocalMedia(rebuilt);
        const next = { ...call, video: true };
        setActiveCall(next);
        syncVcState(next);
      } catch {
        pushToast('Could not enable camera', 'error');
      }
    }
  }, [pushToast, syncVcState]);

  const toggleScreenShare = useCallback(async () => {
    const call = activeCallRef.current;
    if (!call) return;
    if (call.screenSharing && screenTrackRef.current) {
      screenTrackRef.current.stop();
      screenTrackRef.current = null;
      const restore = cameraTrackBackupRef.current;
      cameraTrackBackupRef.current = null;
      await transportRef.current?.replaceVideoTrack(restore ?? null);
      const next = { ...call, screenSharing: false, video: Boolean(restore) };
      setActiveCall(next);
      syncVcState(next);
      return;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 } },
        audio: false,
      });
      const screenTrack = display.getVideoTracks()[0];
      if (!screenTrack) return;
      const curStream = localStreamRef.current ?? new MediaStream();
      cameraTrackBackupRef.current = curStream.getVideoTracks()[0] ?? null;
      screenTrackRef.current = screenTrack;
      await transportRef.current?.replaceVideoTrack(screenTrack);
      screenTrack.onended = () => {
        screenTrackRef.current = null;
        const restore = cameraTrackBackupRef.current;
        cameraTrackBackupRef.current = null;
        void transportRef.current?.replaceVideoTrack(restore ?? null);
        setActiveCall((c) => {
          if (!c) return null;
          const next = { ...c, screenSharing: false, video: Boolean(restore) };
          syncVcState(next);
          return next;
        });
      };
      const next = { ...call, screenSharing: true, video: true };
      setActiveCall(next);
      syncVcState(next);
    } catch {
      pushToast('Screen share cancelled', 'info');
    }
  }, [pushToast, syncVcState]);

  const ringPeer = useCallback(
    async (targetPeerId: string | 'room', video: boolean, channelId?: string) => {
      const callId = `call-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const stream = await acquireMedia(video);
      setLocalStream(stream);
      await transportRef.current?.attachLocalMedia(stream);
      setActiveCall({
        mode: channelId ? 'vc' : 'direct',
        channelId,
        channelName: channelId
          ? voiceChannels.find((c) => c.id === channelId)?.name ?? channelId
          : undefined,
        targetPeerId: targetPeerId === 'room' ? undefined : targetPeerId,
        video,
        muted: false,
        deafened: false,
        screenSharing: false,
        startedAt: Date.now(),
      });
      if (channelId) {
        signalingRef.current?.send({ type: 'vc:join', channelId });
      }
      signalingRef.current?.send({
        type: 'call:ring',
        callId,
        targetPeerId,
        video,
        channelId,
      });
      pushToast(
        targetPeerId === 'room' ? 'Ringing everyone in room…' : 'Ringing peer…',
        'info',
      );
    },
    [acquireMedia, pushToast, voiceChannels],
  );

  const acceptIncomingCall = useCallback(async () => {
    const inc = incomingCall;
    if (!inc) return;
    sounds.stopRingtone();
    setIncomingCall(null);
    signalingRef.current?.send({
      type: 'call:accept',
      callId: inc.callId,
      toPeerId: inc.fromPeer.peerId,
    });
    if (inc.channelId) {
      await joinVoiceChannel(inc.channelId, inc.video);
    } else {
      const stream = await acquireMedia(inc.video);
      setLocalStream(stream);
      await transportRef.current?.attachLocalMedia(stream);
      setActiveCall({
        mode: 'direct',
        targetPeerId: inc.fromPeer.peerId,
        video: inc.video,
        muted: false,
        deafened: false,
        screenSharing: false,
        startedAt: Date.now(),
      });
      void transportRef.current?.ensurePeerConnection(inc.fromPeer.peerId, false);
    }
  }, [acquireMedia, incomingCall, joinVoiceChannel]);

  const declineIncomingCall = useCallback(() => {
    if (!incomingCall) return;
    sounds.stopRingtone();
    signalingRef.current?.send({
      type: 'call:decline',
      callId: incomingCall.callId,
      toPeerId: incomingCall.fromPeer.peerId,
    });
    setIncomingCall(null);
  }, [incomingCall]);

  const generateInviteLink = useCallback(async (): Promise<string> => {
    const id = identityRef.current;
    if (!id) throw new Error('Identity not loaded');
    const invite = await createSignedInvite(
      id,
      networkRef.current.roomId,
      networkRef.current.roomName,
    );
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://veilcomm.app';
    return encodeInviteLink(origin, invite);
  }, []);

  const redeemInvite = useCallback(
    async (inviteInput: string): Promise<{ ok: boolean; message: string }> => {
      try {
        const invite = decodeInviteInput(inviteInput);
        const check = await verifySignedInvite(invite);
        if (!check.valid) return { ok: false, message: check.reason ?? 'Invalid invite' };
        upsertPeerIdentity(invite.inviter, false);
        const nextNet: NetworkSettings = {
          ...networkRef.current,
          roomId: invite.roomId,
          roomName: invite.roomName,
        };
        setNetwork(nextNet);
        if (identityRef.current) {
          connectNetwork(identityRef.current, nextNet);
        }
        pushToast(`Joined room "${invite.roomName}" via signed invite`, 'success');
        return { ok: true, message: `Joined "${invite.roomName}"` };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : 'Malformed invite code',
        };
      }
    },
    [connectNetwork, pushToast, upsertPeerIdentity],
  );

  const setPeerVerified = useCallback((peerId: string, verified: boolean) => {
    setPeers((prev) => {
      const p = prev[peerId];
      if (!p) return prev;
      return {
        ...prev,
        [peerId]: { ...p, verified, verifiedAt: verified ? Date.now() : undefined },
      };
    });
    pushToast(verified ? 'Peer safety number marked Verified' : 'Verification cleared', 'success');
  }, [pushToast]);

  const updateNetworkSettings = useCallback(
    (next: NetworkSettings) => {
      setNetwork(next);
      transportRef.current?.updateSettings(next);
      if (identityRef.current) {
        connectNetwork(identityRef.current, next);
      }
      pushToast('Network & TURN settings applied', 'success');
    },
    [connectNetwork, pushToast],
  );

  const value: AppContextValue = {
    profile,
    vaultExists,
    unlocked,
    busy,
    authError,
    identity,
    signalingStatus,
    network,
    peers,
    textChannels,
    voiceChannels,
    activeChatId,
    activeFolder,
    messages,
    unread,
    stories,
    gallery,
    stickers,
    telemetry,
    localSpeaking,
    localStream,
    remoteStreams,
    activeCall,
    incomingCall,
    transfers,
    toasts,
    pendingInviteUrl,
    mediaStore: mediaStoreRef.current,
    setupNewVault,
    unlockVault,
    lockVault,
    resetVault,
    setActiveChatId,
    setActiveFolder,
    createTextChannel,
    createVoiceChannel,
    sendTextMessage,
    editMessage,
    deleteMessageForEveryone,
    toggleReaction,
    togglePin,
    createPoll,
    votePoll,
    setChatAutoDelete,
    markMessageViewed,
    sendMediaFile,
    toggleTransferPause,
    cancelTransfer,
    saveToLocalGallery,
    deleteGalleryItem,
    exportMediaToDevice,
    loadMediaBlob,
    postStory,
    markStoryViewed,
    addCustomSticker,
    deleteCustomSticker,
    joinVoiceChannel,
    leaveVoiceChannel: leaveCallInternal,
    toggleMute,
    toggleDeafen,
    toggleCamera,
    toggleScreenShare,
    ringPeer,
    acceptIncomingCall,
    declineIncomingCall,
    generateInviteLink,
    redeemInvite,
    setPeerVerified,
    updateNetworkSettings,
    dismissToast,
    pushToast,
    clearPendingInvite: () => setPendingInviteUrl(null),
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
