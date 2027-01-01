export interface VadHandle {
  stop(): void;
}

/**
 * Lightweight Web Audio API Voice Activity Detection (VAD) using RMS energy
 * with hysteresis so speaking indicators glow crisply without flickering.
 */
export function startVoiceActivityDetector(
  stream: MediaStream,
  onSpeakingChange: (speaking: boolean) => void,
  threshold = 0.032,
): VadHandle {
  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    onSpeakingChange(false);
    return { stop: () => {} };
  }

  let stopped = false;
  let audioCtx: AudioContext | null = null;
  let rafId = 0;
  let speaking = false;
  let holdUntil = 0;

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    audioCtx = new AudioCtx();
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.35;
    source.connect(analyser);

    const buffer = new Uint8Array(analyser.fftSize);

    const tick = () => {
      if (stopped) return;
      analyser.getByteTimeDomainData(buffer);
      let sum = 0;
      for (let i = 0; i < buffer.length; i++) {
        const sample = ((buffer[i] ?? 128) - 128) / 128;
        sum += sample * sample;
      }
      const rms = Math.sqrt(sum / buffer.length);
      const now = performance.now();

      if (rms > threshold) {
        holdUntil = now + 260;
        if (!speaking) {
          speaking = true;
          onSpeakingChange(true);
        }
      } else if (speaking && now > holdUntil) {
        speaking = false;
        onSpeakingChange(false);
      }

      rafId = window.setTimeout(tick, 90);
    };

    tick();
  } catch {
    onSpeakingChange(false);
  }

  return {
    stop() {
      stopped = true;
      window.clearTimeout(rafId);
      onSpeakingChange(false);
      if (audioCtx && audioCtx.state !== 'closed') {
        audioCtx.close().catch(() => {});
      }
    },
  };
}
