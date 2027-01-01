import type { ConnectionTelemetry } from '../types';

export interface MediaTransportEvents {
  onRemoteStream: (peerId: string, stream: MediaStream) => void;
  onRemoteStreamRemoved: (peerId: string) => void;
  onDataChannelOpen: (peerId: string) => void;
  onDataChannelClose: (peerId: string) => void;
  onDataMessage: (peerId: string, payload: string | ArrayBuffer) => void;
  onTelemetry: (telemetry: ConnectionTelemetry[]) => void;
  onLocalSpeaking: (speaking: boolean) => void;
}

export interface MediaSignalPayload {
  kind: 'offer' | 'answer' | 'ice';
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

/**
 * Pluggable transport interface so `P2PMeshTransport` (unlimited $0 P2P for 1-on-1
 * & 2–4 person rooms) can later be swapped cleanly for a LiveKit SFU + SFrame E2EE
 * adapter for 5+ person video channels without rewriting UI or chat code.
 */
export interface MediaTransport {
  readonly kind: 'p2p-mesh' | 'livekit-sfu';
  ensurePeerConnection(peerId: string, initiateOffer: boolean): Promise<void>;
  handleSignal(
    fromPeerId: string,
    purpose: 'data' | 'vc' | 'call',
    signal: MediaSignalPayload,
  ): Promise<void>;
  attachLocalMedia(stream: MediaStream | null): Promise<void>;
  replaceVideoTrack(track: MediaStreamTrack | null): Promise<void>;
  sendData(peerId: string, data: string | ArrayBuffer): boolean;
  broadcastData(data: string | ArrayBuffer): number;
  getBufferedAmount(peerId: string): number;
  isDataChannelOpen(peerId: string): boolean;
  closePeer(peerId: string): void;
  closeAllMedia(): void;
  destroy(): void;
}
