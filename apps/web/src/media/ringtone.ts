/**
 * Synthesized Web Audio API chimes & ringtones (zero external audio files, CSP-safe).
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private ringTimer: number | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    try {
      if (!this.ctx || this.ctx.state === 'closed') {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private tone(
    freq: number,
    durationSec: number,
    startOffset = 0,
    gainLevel = 0.08,
    type: OscillatorType = 'sine',
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
    gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffset);
    gain.gain.exponentialRampToValueAtTime(
      gainLevel,
      ctx.currentTime + startOffset + 0.02,
    );
    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      ctx.currentTime + startOffset + durationSec,
    );
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime + startOffset);
    osc.stop(ctx.currentTime + startOffset + durationSec + 0.02);
  }

  playJoinVc(): void {
    this.tone(440, 0.1, 0, 0.06, 'triangle');
    this.tone(660, 0.16, 0.09, 0.07, 'triangle');
  }

  playLeaveVc(): void {
    this.tone(520, 0.1, 0, 0.055, 'triangle');
    this.tone(330, 0.16, 0.09, 0.055, 'triangle');
  }

  playMessageChime(): void {
    this.tone(740, 0.08, 0, 0.04, 'sine');
    this.tone(988, 0.11, 0.07, 0.04, 'sine');
  }

  playMuteToggle(muted: boolean): void {
    this.tone(muted ? 360 : 580, 0.07, 0, 0.045, 'sine');
  }

  startRingtone(): void {
    if (this.ringTimer !== null) return;
    const pulse = () => {
      this.tone(523.25, 0.24, 0, 0.09, 'sine');
      this.tone(659.25, 0.24, 0.02, 0.07, 'sine');
      this.tone(523.25, 0.26, 0.34, 0.09, 'sine');
      this.tone(783.99, 0.26, 0.36, 0.07, 'sine');
    };
    pulse();
    this.ringTimer = window.setInterval(pulse, 1900);
  }

  stopRingtone(): void {
    if (this.ringTimer !== null) {
      window.clearInterval(this.ringTimer);
      this.ringTimer = null;
    }
  }
}

export const sounds = new SoundEngine();
