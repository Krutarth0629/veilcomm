import type { ConnectionTelemetry, NetworkSettings } from '../types';
import { buildRtcConfiguration } from './iceConfig';
import type {
  MediaSignalPayload,
  MediaTransport,
  MediaTransportEvents,
} from './MediaTransport';
import { startVoiceActivityDetector, type VadHandle } from './vad';

interface PeerSlot {
  peerId: string;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  remoteStream: MediaStream;
  makingOffer: boolean;
  polite: boolean;
  ignoreOffer: boolean;
  remoteVad: VadHandle | null;
  remoteSpeaking: boolean;
  pendingIce: RTCIceCandidateInit[];
}

export type SignalSendFn = (
  toPeerId: string,
  purpose: 'data' | 'vc' | 'call',
  data: MediaSignalPayload,
) => void;

/**
 * Full-mesh WebRTC peer-to-peer transport (DTLS-SRTP encrypted).
 * Handles:
 *  - Persistent encrypted DataChannel ("veil-e2ee") for instant P2P chat, stories, & multi-GB chunked files
 *  - Seamless media track renegotiation for VC join/leave, direct calls, camera, and screen sharing
 *  - Perfect-negotiation glare resolution (`polite` role ordered by peerId)
 *  - Real-time `getStats()` RTT ping (ms) + Direct P2P vs TURN Relay detection
 *  - Global TURN fallback (`turns:...:443?transport=tcp`) & Hide-IP (`relay`-only) policy
 *  - Web Audio VAD speaking detection
 */
export class P2PMeshTransport implements MediaTransport {
  readonly kind = 'p2p-mesh' as const;

  private readonly peers = new Map<string, PeerSlot>();
  private localStream: MediaStream | null = null;
  private localVad: VadHandle | null = null;
  private statsTimer: number | null = null;
  private settings: NetworkSettings;
  private rtcConfigPromise: Promise<RTCConfiguration>;

  constructor(
    private readonly localPeerId: string,
    settings: NetworkSettings,
    private readonly sendSignal: SignalSendFn,
    private readonly events: MediaTransportEvents,
  ) {
    this.settings = settings;
    this.rtcConfigPromise = buildRtcConfiguration(settings);
    this.statsTimer = window.setInterval(() => {
      void this.collectTelemetry();
    }, 2000);
  }

  updateSettings(settings: NetworkSettings): void {
    this.settings = settings;
    this.rtcConfigPromise = buildRtcConfiguration(settings);
  }

  async ensurePeerConnection(
    peerId: string,
    initiateOffer: boolean,
  ): Promise<void> {
    if (peerId === this.localPeerId) return;
    const existing = this.peers.get(peerId);
    if (existing) {
      if (initiateOffer && existing.pc.signalingState === 'stable') {
        await this.createAndSendOffer(existing, 'data');
      }
      return;
    }

    const rtcConfig = await this.rtcConfigPromise;
    const pc = new RTCPeerConnection(rtcConfig);
    const remoteStream = new MediaStream();
    const polite = this.localPeerId < peerId;

    const slot: PeerSlot = {
      peerId,
      pc,
      dc: null,
      remoteStream,
      makingOffer: false,
      polite,
      ignoreOffer: false,
      remoteVad: null,
      remoteSpeaking: false,
      pendingIce: [],
    };
    this.peers.set(peerId, slot);

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.sendSignal(peerId, 'data', {
          kind: 'ice',
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    pc.onnegotiationneeded = async () => {
      try {
        slot.makingOffer = true;
        await pc.setLocalDescription();
        if (pc.localDescription) {
          this.sendSignal(peerId, this.localStream ? 'vc' : 'data', {
            kind: 'offer',
            sdp: pc.localDescription.toJSON(),
          });
        }
      } catch {
        // glare handled cleanly by perfect negotiation
      } finally {
        slot.makingOffer = false;
      }
    };

    pc.ontrack = (ev) => {
      const stream = ev.streams[0];
      if (stream) {
        for (const t of stream.getTracks()) {
          if (!slot.remoteStream.getTrackById(t.id)) {
            slot.remoteStream.addTrack(t);
          }
        }
      } else if (!slot.remoteStream.getTrackById(ev.track.id)) {
        slot.remoteStream.addTrack(ev.track);
      }

      if (ev.track.kind === 'audio') {
        slot.remoteVad?.stop();
        slot.remoteVad = startVoiceActivityDetector(
          slot.remoteStream,
          (speaking) => {
            slot.remoteSpeaking = speaking;
          },
        );
      }

      ev.track.onended = () => {
        slot.remoteStream.removeTrack(ev.track);
        this.events.onRemoteStream(peerId, slot.remoteStream);
      };

      this.events.onRemoteStream(peerId, slot.remoteStream);
    };

    pc.ondatachannel = (ev) => {
      if (ev.channel.label === 'veil-e2ee') {
        this.wireDataChannel(slot, ev.channel);
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        try {
          pc.restartIce();
        } catch {
          // ignore
        }
      }
      if (pc.connectionState === 'closed') {
        this.events.onRemoteStreamRemoved(peerId);
      }
    };

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    if (initiateOffer) {
      const dc = pc.createDataChannel('veil-e2ee', { ordered: true });
      this.wireDataChannel(slot, dc);
      await this.createAndSendOffer(slot, 'data');
    }
  }

  private async createAndSendOffer(
    slot: PeerSlot,
    purpose: 'data' | 'vc' | 'call',
  ): Promise<void> {
    if (slot.makingOffer) return;
    try {
      slot.makingOffer = true;
      const offer = await slot.pc.createOffer();
      await slot.pc.setLocalDescription(offer);
      if (slot.pc.localDescription) {
        this.sendSignal(slot.peerId, purpose, {
          kind: 'offer',
          sdp: slot.pc.localDescription.toJSON(),
        });
      }
    } catch {
      // ignore transient negotiation errors
    } finally {
      slot.makingOffer = false;
    }
  }

  private wireDataChannel(slot: PeerSlot, dc: RTCDataChannel): void {
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = 64 * 1024;
    slot.dc = dc;

    dc.onopen = () => {
      this.events.onDataChannelOpen(slot.peerId);
    };
    dc.onclose = () => {
      this.events.onDataChannelClose(slot.peerId);
    };
    dc.onmessage = (ev) => {
      this.events.onDataMessage(slot.peerId, ev.data as string | ArrayBuffer);
    };
  }

  async handleSignal(
    fromPeerId: string,
    purpose: 'data' | 'vc' | 'call',
    signal: MediaSignalPayload,
  ): Promise<void> {
    if (fromPeerId === this.localPeerId) return;
    if (!this.peers.has(fromPeerId)) {
      await this.ensurePeerConnection(fromPeerId, false);
    }
    const slot = this.peers.get(fromPeerId);
    if (!slot) return;
    const { pc } = slot;

    try {
      if (signal.kind === 'offer' || signal.kind === 'answer') {
        const desc = signal.sdp;
        if (!desc) return;
        const offerCollision =
          desc.type === 'offer' &&
          (slot.makingOffer || pc.signalingState !== 'stable');
        slot.ignoreOffer = !slot.polite && offerCollision;
        if (slot.ignoreOffer) return;

        await pc.setRemoteDescription(desc);
        await this.flushPendingIce(slot);

        if (desc.type === 'offer') {
          await pc.setLocalDescription();
          if (pc.localDescription) {
            this.sendSignal(fromPeerId, purpose, {
              kind: 'answer',
              sdp: pc.localDescription.toJSON(),
            });
          }
        }
      } else if (signal.kind === 'ice' && signal.candidate) {
        if (pc.remoteDescription) {
          try {
            await pc.addIceCandidate(signal.candidate);
          } catch (err) {
            if (!slot.ignoreOffer) {
              console.warn('ICE add error:', err);
            }
          }
        } else {
          slot.pendingIce.push(signal.candidate);
        }
      }
    } catch (err) {
      console.warn('WebRTC signaling error:', err);
    }
  }

  private async flushPendingIce(slot: PeerSlot): Promise<void> {
    while (slot.pendingIce.length > 0) {
      const cand = slot.pendingIce.shift();
      if (cand) {
        try {
          await slot.pc.addIceCandidate(cand);
        } catch {
          // ignore stale candidates
        }
      }
    }
  }

  async attachLocalMedia(stream: MediaStream | null): Promise<void> {
    this.localVad?.stop();
    this.localVad = null;
    this.localStream = stream;

    if (stream) {
      this.localVad = startVoiceActivityDetector(stream, (speaking) => {
        this.events.onLocalSpeaking(speaking);
      });
    }

    for (const slot of this.peers.values()) {
      const senders = slot.pc.getSenders();
      if (!stream) {
        for (const sender of senders) {
          if (sender.track) {
            try {
              slot.pc.removeTrack(sender);
            } catch {
              // ignore
            }
          }
        }
        continue;
      }

      for (const track of stream.getTracks()) {
        const existingSender = senders.find(
          (s) => s.track && s.track.kind === track.kind,
        );
        if (existingSender) {
          await existingSender.replaceTrack(track);
        } else {
          slot.pc.addTrack(track, stream);
        }
      }
      // Remove tracks whose kind is no longer in localStream
      for (const sender of senders) {
        if (
          sender.track &&
          !stream.getTracks().some((t) => t.kind === sender.track?.kind)
        ) {
          try {
            slot.pc.removeTrack(sender);
          } catch {
            // ignore
          }
        }
      }
    }
  }

  async replaceVideoTrack(track: MediaStreamTrack | null): Promise<void> {
    for (const slot of this.peers.values()) {
      const sender = slot.pc
        .getSenders()
        .find((s) => s.track && s.track.kind === 'video');
      if (sender) {
        await sender.replaceTrack(track);
      } else if (track && this.localStream) {
        slot.pc.addTrack(track, this.localStream);
      }
    }
  }

  sendData(peerId: string, data: string | ArrayBuffer): boolean {
    const slot = this.peers.get(peerId);
    if (!slot?.dc || slot.dc.readyState !== 'open') return false;
    try {
      if (typeof data === 'string') {
        slot.dc.send(data);
      } else {
        slot.dc.send(data);
      }
      return true;
    } catch {
      return false;
    }
  }

  broadcastData(data: string | ArrayBuffer): number {
    let count = 0;
    for (const peerId of this.peers.keys()) {
      if (this.sendData(peerId, data)) count++;
    }
    return count;
  }

  getBufferedAmount(peerId: string): number {
    return this.peers.get(peerId)?.dc?.bufferedAmount ?? 0;
  }

  isDataChannelOpen(peerId: string): boolean {
    return this.peers.get(peerId)?.dc?.readyState === 'open';
  }

  waitForBufferDrain(peerId: string, maxBuffered = 512 * 1024): Promise<void> {
    const slot = this.peers.get(peerId);
    const dc = slot?.dc;
    if (!dc || dc.readyState !== 'open' || dc.bufferedAmount <= maxBuffered) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const done = () => {
        dc.removeEventListener('bufferedamountlow', done);
        dc.removeEventListener('close', done);
        resolve();
      };
      dc.addEventListener('bufferedamountlow', done, { once: true });
      dc.addEventListener('close', done, { once: true });
    });
  }

  closePeer(peerId: string): void {
    const slot = this.peers.get(peerId);
    if (!slot) return;
    slot.remoteVad?.stop();
    try {
      slot.dc?.close();
    } catch {
      // ignore
    }
    try {
      slot.pc.close();
    } catch {
      // ignore
    }
    this.peers.delete(peerId);
    this.events.onRemoteStreamRemoved(peerId);
  }

  closeAllMedia(): void {
    this.localVad?.stop();
    this.localVad = null;
    this.localStream = null;
    for (const slot of this.peers.values()) {
      for (const sender of slot.pc.getSenders()) {
        if (sender.track) {
          try {
            slot.pc.removeTrack(sender);
          } catch {
            // ignore
          }
        }
      }
      slot.remoteVad?.stop();
      slot.remoteVad = null;
      slot.remoteSpeaking = false;
      for (const track of slot.remoteStream.getTracks()) {
        slot.remoteStream.removeTrack(track);
      }
      this.events.onRemoteStreamRemoved(slot.peerId);
    }
  }

  private async collectTelemetry(): Promise<void> {
    const rows: ConnectionTelemetry[] = [];
    for (const slot of this.peers.values()) {
      let rttMs: number | null = null;
      let route: 'direct' | 'relay' | 'unknown' = 'unknown';
      let localCandidateType = 'unknown';
      let remoteCandidateType = 'unknown';

      try {
        const stats = await slot.pc.getStats();
        let activePair: Record<string, unknown> | null = null;
        const candidates = new Map<string, Record<string, unknown>>();

        stats.forEach((report) => {
          const rec = report as unknown as Record<string, unknown>;
          if (rec.type === 'local-candidate' || rec.type === 'remote-candidate') {
            candidates.set(String(rec.id), rec);
          }
          if (
            rec.type === 'candidate-pair' &&
            (rec.nominated === true || rec.state === 'succeeded') &&
            rec.currentRoundTripTime !== undefined
          ) {
            if (!activePair || rec.nominated === true) {
              activePair = rec;
            }
          }
        });

        if (activePair) {
          const pair = activePair as Record<string, unknown>;
          if (typeof pair.currentRoundTripTime === 'number') {
            rttMs = Math.round(pair.currentRoundTripTime * 1000);
          }
          const lc = candidates.get(String(pair.localCandidateId));
          const rc = candidates.get(String(pair.remoteCandidateId));
          localCandidateType = String(lc?.candidateType ?? 'unknown');
          remoteCandidateType = String(rc?.candidateType ?? 'unknown');
          route =
            localCandidateType === 'relay' || remoteCandidateType === 'relay'
              ? 'relay'
              : localCandidateType !== 'unknown'
                ? 'direct'
                : 'unknown';
        }
      } catch {
        // ignore closed pc
      }

      rows.push({
        peerId: slot.peerId,
        connectionState: slot.pc.connectionState,
        iceState: slot.pc.iceConnectionState,
        rttMs,
        route:
          this.settings.iceTransportPolicy === 'relay' && route === 'unknown'
            ? 'relay'
            : route,
        localCandidateType,
        remoteCandidateType,
        dataChannelOpen: slot.dc?.readyState === 'open',
        speaking: slot.remoteSpeaking,
      });
    }
    this.events.onTelemetry(rows);
  }

  destroy(): void {
    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    this.localVad?.stop();
    for (const peerId of Array.from(this.peers.keys())) {
      this.closePeer(peerId);
    }
  }
}
