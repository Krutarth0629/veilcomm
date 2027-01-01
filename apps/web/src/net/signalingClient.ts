import type {
  ClientToServerMessage,
  ServerToClientMessage,
  SignalingPeer,
  SignalPurpose,
} from '@veilcomm/signaling-protocol';

export interface SignalingCallbacks {
  onStatusChange: (status: 'connecting' | 'open' | 'closed') => void;
  onMessage: (msg: ServerToClientMessage) => void;
}

/**
 * Reconnecting typed WebSocket signaling client.
 * Supports optional group `ACCESS_PASSCODE` authentication without embedding
 * secrets in the public frontend bundle.
 */
export class SignalingClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private closedByUser = false;
  private attempt = 0;
  private baseUrl = '';
  private roomId = '';
  private accessPasscode = '';
  private selfPeer: Omit<SignalingPeer, 'connectedAt'> | null = null;

  constructor(private readonly callbacks: SignalingCallbacks) {}

  connect(
    baseUrl: string,
    roomId: string,
    selfPeer: Omit<SignalingPeer, 'connectedAt'>,
    accessPasscode = '',
  ): void {
    this.closedByUser = false;
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.roomId = roomId;
    this.accessPasscode = accessPasscode.trim();
    this.selfPeer = selfPeer;
    this.openSocket();
  }

  private openSocket(): void {
    if (this.closedByUser) return;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    const query = this.accessPasscode
      ? `?passcode=${encodeURIComponent(this.accessPasscode)}`
      : '';
    const url = `${this.baseUrl}/ws/${encodeURIComponent(this.roomId)}${query}`;
    this.callbacks.onStatusChange('connecting');

    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws = ws;

    ws.onopen = () => {
      this.attempt = 0;
      this.callbacks.onStatusChange('open');
      if (this.selfPeer) {
        this.send({
          type: 'hello',
          roomId: this.roomId,
          peer: this.selfPeer,
        });
      }
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        const msg = JSON.parse(ev.data) as ServerToClientMessage;
        this.callbacks.onMessage(msg);
      } catch {
        // ignore invalid frames
      }
    };

    ws.onclose = () => {
      this.callbacks.onStatusChange('closed');
      if (!this.closedByUser) {
        this.scheduleReconnect();
      }
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null || this.closedByUser) return;
    const delay = Math.min(1000 * 1.6 ** this.attempt, 12000);
    this.attempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  send(msg: ClientToServerMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  sendRtcSignal(
    toPeerId: string,
    purpose: SignalPurpose,
    data: unknown,
    channelId?: string,
  ): void {
    this.send({
      type: 'rtc:signal',
      toPeerId,
      purpose,
      channelId,
      data,
    });
  }

  disconnect(): void {
    this.closedByUser = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.callbacks.onStatusChange('closed');
  }
}
