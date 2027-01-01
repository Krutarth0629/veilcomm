import {
  DEFAULT_VOICE_CHANNELS,
  sanitizeChannelSlug,
  type ClientToServerMessage,
  type ServerToClientMessage,
  type SignalingPeer,
  type VoiceChannelState,
  type VoiceMemberState,
} from './protocol.js';

export interface SocketHandle {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

interface ClientSession {
  socket: SocketHandle;
  peer: SignalingPeer | null;
}

/**
 * Pure zero-knowledge room state machine shared identically by:
 * - Cloudflare Durable Object (`VeilRoomDO`)
 * - Local Node WebSocket dev server (`local-server.ts`)
 *
 * Never stores plaintext messages, chat history, or media. Only routes presence,
 * persistent voice-channel membership, ringing, SDP/ICE signals, and opaque
 * encrypted envelopes in memory.
 */
export class RoomCore {
  private readonly roomId: string;
  private readonly sessions = new Map<SocketHandle, ClientSession>();
  private readonly peerToSocket = new Map<string, SocketHandle>();
  private readonly voiceChannels = new Map<string, VoiceChannelState>();

  constructor(roomId: string) {
    this.roomId = roomId;
    for (const def of DEFAULT_VOICE_CHANNELS) {
      this.voiceChannels.set(def.id, {
        id: def.id,
        name: def.name,
        createdBy: 'system',
        isDefault: true,
        members: [],
      });
    }
  }

  getPeerCount(): number {
    return this.peerToSocket.size;
  }

  getVoiceChannelsSnapshot(): VoiceChannelState[] {
    return Array.from(this.voiceChannels.values()).map((ch) => ({
      ...ch,
      members: ch.members.map((m) => ({ ...m })),
    }));
  }

  handleConnect(socket: SocketHandle): void {
    this.sessions.set(socket, { socket, peer: null });
  }

  handleDisconnect(socket: SocketHandle): void {
    const session = this.sessions.get(socket);
    this.sessions.delete(socket);
    if (!session?.peer) return;

    const peerId = session.peer.peerId;
    if (this.peerToSocket.get(peerId) === socket) {
      this.peerToSocket.delete(peerId);
      const vcChanged = this.removePeerFromAllVoiceChannels(peerId);
      this.broadcast({ type: 'peer:left', peerId });
      if (vcChanged) {
        this.broadcast({
          type: 'vc:list',
          voiceChannels: this.getVoiceChannelsSnapshot(),
        });
      }
    }
  }

  handleRawMessage(socket: SocketHandle, raw: string): void {
    // Reject oversized payloads (1 MiB ceiling) to keep relay lightweight & DoS-resistant.
    if (raw.length > 1_048_576) {
      this.send(socket, {
        type: 'error',
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Signaling payload exceeds 1 MiB limit',
      });
      return;
    }

    let msg: ClientToServerMessage;
    try {
      msg = JSON.parse(raw) as ClientToServerMessage;
    } catch {
      this.send(socket, {
        type: 'error',
        code: 'INVALID_JSON',
        message: 'Malformed JSON signaling frame',
      });
      return;
    }

    if (!msg || typeof msg.type !== 'string') {
      this.send(socket, {
        type: 'error',
        code: 'INVALID_MESSAGE',
        message: 'Missing signaling message type',
      });
      return;
    }

    this.handleMessage(socket, msg);
  }

  private handleMessage(socket: SocketHandle, msg: ClientToServerMessage): void {
    const session = this.sessions.get(socket);
    if (!session) return;

    if (msg.type === 'ping') {
      this.send(socket, { type: 'pong', ts: msg.ts, serverTs: Date.now() });
      return;
    }

    if (msg.type === 'hello') {
      if (!msg.peer?.peerId || !msg.peer?.signPublicKey || !msg.peer?.dhPublicKey) {
        this.send(socket, {
          type: 'error',
          code: 'INVALID_HELLO',
          message: 'Missing peer cryptographic identity fields',
        });
        return;
      }

      // Close any stale socket belonging to the same peerId cleanly.
      const prevSocket = this.peerToSocket.get(msg.peer.peerId);
      if (prevSocket && prevSocket !== socket) {
        this.sessions.delete(prevSocket);
        try {
          prevSocket.close(4000, 'Replaced by new connection');
        } catch {
          // ignore
        }
      }

      const peer: SignalingPeer = {
        peerId: msg.peer.peerId,
        displayName: (msg.peer.displayName || 'Anonymous').slice(0, 48),
        deviceId: msg.peer.deviceId,
        signPublicKey: msg.peer.signPublicKey,
        dhPublicKey: msg.peer.dhPublicKey,
        createdAt: msg.peer.createdAt || Date.now(),
        connectedAt: Date.now(),
      };
      session.peer = peer;
      this.peerToSocket.set(peer.peerId, socket);

      const peers: SignalingPeer[] = [];
      for (const s of this.sessions.values()) {
        if (s.peer) peers.push(s.peer);
      }

      this.send(socket, {
        type: 'welcome',
        roomId: this.roomId,
        selfPeerId: peer.peerId,
        peers,
        voiceChannels: this.getVoiceChannelsSnapshot(),
      });
      this.broadcastExcept(socket, { type: 'peer:joined', peer });
      return;
    }

    if (!session.peer) {
      this.send(socket, {
        type: 'error',
        code: 'UNAUTHENTICATED',
        message: 'Send hello before signaling',
      });
      return;
    }

    const fromPeer = session.peer;

    switch (msg.type) {
      case 'vc:create': {
        const slug = sanitizeChannelSlug(msg.name);
        let id = `vc-${slug}`;
        let suffix = 2;
        while (this.voiceChannels.has(id)) {
          id = `vc-${slug}-${suffix++}`;
        }
        this.voiceChannels.set(id, {
          id,
          name: slug,
          createdBy: fromPeer.peerId,
          isDefault: false,
          members: [],
        });
        this.broadcast({
          type: 'vc:list',
          voiceChannels: this.getVoiceChannelsSnapshot(),
        });
        break;
      }

      case 'vc:join': {
        const ch = this.voiceChannels.get(msg.channelId);
        if (!ch) {
          this.send(socket, {
            type: 'error',
            code: 'VC_NOT_FOUND',
            message: `Voice channel ${msg.channelId} not found`,
          });
          return;
        }
        // Leave any other VC first (Discord-style single active VC per user).
        this.removePeerFromAllVoiceChannels(fromPeer.peerId);
        const member: VoiceMemberState = {
          peerId: fromPeer.peerId,
          displayName: fromPeer.displayName,
          muted: false,
          deafened: false,
          videoOn: false,
          screenSharing: false,
          joinedAt: Date.now(),
        };
        ch.members.push(member);
        this.broadcast({
          type: 'vc:list',
          voiceChannels: this.getVoiceChannelsSnapshot(),
        });
        break;
      }

      case 'vc:leave': {
        const ch = this.voiceChannels.get(msg.channelId);
        if (!ch) return;
        const before = ch.members.length;
        ch.members = ch.members.filter((m) => m.peerId !== fromPeer.peerId);
        if (ch.members.length !== before) {
          this.broadcast({
            type: 'vc:list',
            voiceChannels: this.getVoiceChannelsSnapshot(),
          });
        }
        break;
      }

      case 'vc:state': {
        const ch = this.voiceChannels.get(msg.channelId);
        if (!ch) return;
        const member = ch.members.find((m) => m.peerId === fromPeer.peerId);
        if (!member) return;
        member.muted = Boolean(msg.muted);
        member.deafened = Boolean(msg.deafened);
        member.videoOn = Boolean(msg.videoOn);
        member.screenSharing = Boolean(msg.screenSharing);
        this.broadcast({
          type: 'vc:list',
          voiceChannels: this.getVoiceChannelsSnapshot(),
        });
        break;
      }

      case 'call:ring': {
        const incoming: ServerToClientMessage = {
          type: 'call:incoming',
          callId: msg.callId,
          fromPeer,
          video: Boolean(msg.video),
          channelId: msg.channelId,
          target: msg.targetPeerId === 'room' ? 'room' : 'direct',
        };
        if (msg.targetPeerId === 'room') {
          this.broadcastExcept(socket, incoming);
        } else {
          this.sendToPeer(msg.targetPeerId, incoming);
        }
        break;
      }

      case 'call:accept': {
        this.sendToPeer(msg.toPeerId, {
          type: 'call:accepted',
          callId: msg.callId,
          fromPeerId: fromPeer.peerId,
        });
        break;
      }

      case 'call:decline': {
        this.sendToPeer(msg.toPeerId, {
          type: 'call:declined',
          callId: msg.callId,
          fromPeerId: fromPeer.peerId,
          reason: msg.reason,
        });
        break;
      }

      case 'call:cancel': {
        const out: ServerToClientMessage = {
          type: 'call:cancelled',
          callId: msg.callId,
          fromPeerId: fromPeer.peerId,
        };
        if (msg.toPeerId === 'room') {
          this.broadcastExcept(socket, out);
        } else {
          this.sendToPeer(msg.toPeerId, out);
        }
        break;
      }

      case 'rtc:signal': {
        this.sendToPeer(msg.toPeerId, {
          type: 'rtc:signal',
          fromPeerId: fromPeer.peerId,
          channelId: msg.channelId,
          purpose: msg.purpose,
          data: msg.data,
        });
        break;
      }

      case 'e2ee:relay': {
        // Blind forward of opaque end-to-end encrypted envelope (zero storage, zero decryption).
        const out: ServerToClientMessage = {
          type: 'e2ee:relay',
          fromPeerId: fromPeer.peerId,
          toPeerId: msg.toPeerId,
          envelope: msg.envelope,
        };
        if (msg.toPeerId === '*') {
          this.broadcastExcept(socket, out);
        } else {
          this.sendToPeer(msg.toPeerId, out);
        }
        break;
      }
    }
  }

  private removePeerFromAllVoiceChannels(peerId: string): boolean {
    let changed = false;
    for (const ch of this.voiceChannels.values()) {
      const before = ch.members.length;
      ch.members = ch.members.filter((m) => m.peerId !== peerId);
      if (ch.members.length !== before) changed = true;
    }
    return changed;
  }

  private send(socket: SocketHandle, message: ServerToClientMessage): void {
    try {
      socket.send(JSON.stringify(message));
    } catch {
      // socket may have closed concurrently
    }
  }

  private sendToPeer(peerId: string, message: ServerToClientMessage): void {
    const target = this.peerToSocket.get(peerId);
    if (target) {
      this.send(target, message);
    }
  }

  private broadcast(message: ServerToClientMessage): void {
    const serialized = JSON.stringify(message);
    for (const session of this.sessions.values()) {
      if (!session.peer) continue;
      try {
        session.socket.send(serialized);
      } catch {
        // ignore
      }
    }
  }

  private broadcastExcept(
    excluded: SocketHandle,
    message: ServerToClientMessage,
  ): void {
    const serialized = JSON.stringify(message);
    for (const session of this.sessions.values()) {
      if (!session.peer || session.socket === excluded) continue;
      try {
        session.socket.send(serialized);
      } catch {
        // ignore
      }
    }
  }
}
