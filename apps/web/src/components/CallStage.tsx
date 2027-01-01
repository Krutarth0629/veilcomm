import React, { useEffect, useRef } from 'react';
import {
  Headphones,
  HeadphoneOff,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Shield,
  Video,
  VideoOff,
  MessageSquare,
} from 'lucide-react';
import { useApp } from '../store/appStore';

const StreamVideoTile: React.FC<{
  stream: MediaStream | null;
  label: string;
  muted?: boolean;
  isLocal?: boolean;
  speaking?: boolean;
  rttMs?: number | null;
  route?: 'direct' | 'relay' | 'unknown';
  videoOn?: boolean;
}> = ({ stream, label, muted, isLocal, speaking, rttMs, route, videoOn }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
    }
    if (audioRef.current && !isLocal) {
      audioRef.current.srcObject = stream;
    }
  }, [stream, isLocal]);

  const hasVideo =
    videoOn ?? Boolean(stream && stream.getVideoTracks().some((t) => t.readyState === 'live'));

  return (
    <div
      className={`relative flex aspect-video items-center justify-center overflow-hidden rounded-2xl border-2 bg-[#101623] transition ${
        speaking ? 'speaking-glow' : 'border-white/10'
      }`}
    >
      {stream && hasVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isLocal || muted}
          className={`h-full w-full object-cover ${isLocal ? 'scale-x-[-1]' : ''}`}
        />
      ) : (
        <div className="flex flex-col items-center gap-3">
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-violet-600/80 to-cyan-600/80 text-2xl font-bold text-white shadow-xl">
            {label.slice(0, 2).toUpperCase()}
          </div>
          <span className="text-sm font-medium text-slate-300">{label}</span>
        </div>
      )}
      {!isLocal && stream && <audio ref={audioRef} autoPlay muted={muted} />}

      <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-black/65 px-2.5 py-1 text-xs font-medium text-white backdrop-blur">
          {label}
          {isLocal && <span className="text-[10px] text-slate-400">(You)</span>}
        </span>
        <div className="flex items-center gap-1.5">
          {route && route !== 'unknown' && (
            <span
              className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] backdrop-blur ${
                route === 'relay'
                  ? 'bg-amber-500/30 text-amber-200'
                  : 'bg-emerald-500/30 text-emerald-200'
              }`}
            >
              {route === 'relay' ? 'TURN' : 'P2P'}
            </span>
          )}
          {rttMs != null && (
            <span className="rounded-md bg-black/65 px-1.5 py-0.5 font-mono text-[10px] text-slate-200 backdrop-blur">
              {rttMs}ms
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

export const CallStage: React.FC<{ onBackToChat: () => void }> = ({ onBackToChat }) => {
  const {
    identity,
    peers,
    activeCall,
    localStream,
    remoteStreams,
    telemetry,
    localSpeaking,
    toggleMute,
    toggleDeafen,
    toggleCamera,
    toggleScreenShare,
    leaveVoiceChannel,
  } = useApp();

  if (!activeCall) return null;

  const remoteEntries = Object.entries(remoteStreams);
  const totalTiles = 1 + remoteEntries.length;
  const gridCols =
    totalTiles === 1
      ? 'grid-cols-1 max-w-2xl'
      : totalTiles === 2
        ? 'grid-cols-1 md:grid-cols-2 max-w-5xl'
        : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 max-w-6xl';

  return (
    <div className="flex h-full flex-col bg-[#080b12]">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300">
            <Shield className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white">
              {activeCall.mode === 'vc'
                ? `Voice Channel · #${activeCall.channelName}`
                : 'End-to-End Encrypted Direct Call'}
            </h2>
            <p className="text-[11px] text-slate-400">
              DTLS-SRTP media · Unlimited duration · $0 P2P mesh
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onBackToChat}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
        >
          <MessageSquare className="h-3.5 w-3.5" /> Chat
        </button>
      </div>

      <div className="flex flex-1 items-center justify-center overflow-y-auto p-4 sm:p-6">
        <div className={`grid w-full gap-4 ${gridCols}`}>
          <StreamVideoTile
            stream={localStream}
            label={identity?.displayName ?? 'You'}
            isLocal
            muted
            speaking={localSpeaking}
            videoOn={activeCall.video || activeCall.screenSharing}
          />
          {remoteEntries.map(([peerId, stream]) => {
            const tel = telemetry[peerId];
            return (
              <StreamVideoTile
                key={peerId}
                stream={stream}
                label={peers[peerId]?.identity.displayName ?? peerId.slice(0, 8)}
                muted={activeCall.deafened}
                speaking={tel?.speaking}
                rttMs={tel?.rttMs}
                route={tel?.route}
              />
            );
          })}
          {remoteEntries.length === 0 && (
            <div className="flex aspect-video items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-6 text-center">
              <div>
                <p className="text-sm font-medium text-slate-300">
                  Waiting for others to join…
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Anyone in this room can drop in anytime, or click the phone icon next to a friend to ring them.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="pb-safe flex items-center justify-center gap-3 border-t border-white/10 bg-[#0b0f18] px-4 py-3.5">
        <button
          type="button"
          onClick={toggleMute}
          className={`flex h-12 w-12 items-center justify-center rounded-2xl transition ${
            activeCall.muted
              ? 'bg-rose-500/25 text-rose-300 ring-1 ring-rose-500/40'
              : 'bg-white/10 text-white hover:bg-white/15'
          }`}
          title={activeCall.muted ? 'Unmute' : 'Mute'}
        >
          {activeCall.muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
        </button>
        <button
          type="button"
          onClick={toggleDeafen}
          className={`flex h-12 w-12 items-center justify-center rounded-2xl transition ${
            activeCall.deafened
              ? 'bg-rose-500/25 text-rose-300 ring-1 ring-rose-500/40'
              : 'bg-white/10 text-white hover:bg-white/15'
          }`}
          title={activeCall.deafened ? 'Undeafen' : 'Deafen'}
        >
          {activeCall.deafened ? (
            <HeadphoneOff className="h-5 w-5" />
          ) : (
            <Headphones className="h-5 w-5" />
          )}
        </button>
        <button
          type="button"
          onClick={() => void toggleCamera()}
          className={`flex h-12 w-12 items-center justify-center rounded-2xl transition ${
            activeCall.video
              ? 'bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-500/40'
              : 'bg-white/10 text-white hover:bg-white/15'
          }`}
          title="Toggle camera"
        >
          {activeCall.video ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
        </button>
        <button
          type="button"
          onClick={() => void toggleScreenShare()}
          className={`flex h-12 w-12 items-center justify-center rounded-2xl transition ${
            activeCall.screenSharing
              ? 'bg-violet-500/30 text-violet-200 ring-1 ring-violet-500/40'
              : 'bg-white/10 text-white hover:bg-white/15'
          }`}
          title="Share screen"
        >
          <MonitorUp className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={leaveVoiceChannel}
          className="flex h-12 items-center gap-2 rounded-2xl bg-rose-600 px-5 font-semibold text-white shadow-lg shadow-rose-900/40 transition hover:bg-rose-500"
        >
          <PhoneOff className="h-5 w-5" />
          <span>Leave</span>
        </button>
      </div>
    </div>
  );
};
