import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BellOff,
  Camera,
  Clock,
  Eye,
  EyeOff,
  Flame,
  Mic,
  Paperclip,
  Send,
  Smile,
  Square,
  Video,
  X,
} from 'lucide-react';
import type { ChatMessage, SnapMode } from '../types';

interface ComposerProps {
  chatId: string;
  replyTo: ChatMessage | null;
  editing: ChatMessage | null;
  onCancelReplyOrEdit: () => void;
  onSendText: (text: string, opts: { silent: boolean; scheduledFor?: number }) => void;
  onCommitEdit: (msgId: string, text: string) => void;
  onSendFile: (
    file: File,
    opts: { spoiler: boolean; snapMode: SnapMode },
  ) => void;
  onSendVoiceNote: (blob: Blob, durationSec: number, waveform: number[]) => void;
  onSendVideoNote: (blob: Blob, durationSec: number) => void;
  onOpenCamera: () => void;
  onOpenPoll: () => void;
  onOpenStickers: () => void;
}

const SNAP_MODES: Array<{ id: SnapMode; label: string }> = [
  { id: 'normal', label: 'Normal' },
  { id: 'view-once', label: 'View Once' },
  { id: 'timed-3', label: '3s' },
  { id: 'timed-5', label: '5s' },
  { id: 'timed-10', label: '10s' },
];

export const Composer: React.FC<ComposerProps> = ({
  replyTo,
  editing,
  onCancelReplyOrEdit,
  onSendText,
  onCommitEdit,
  onSendFile,
  onSendVoiceNote,
  onSendVideoNote,
  onOpenCamera,
  onOpenPoll,
  onOpenStickers,
}) => {
  const [text, setText] = useState('');
  const [silent, setSilent] = useState(false);
  const [spoilerMedia, setSpoilerMedia] = useState(false);
  const [snapMode, setSnapMode] = useState<SnapMode>('normal');
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleMins, setScheduleMins] = useState(5);

  // Voice & circular video note recording
  const [recordingMode, setRecordingMode] = useState<'none' | 'voice' | 'video-note'>('none');
  const [recSec, setRecSec] = useState(0);
  const [waveform, setWaveform] = useState<number[]>([]);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recStreamRef = useRef<MediaStream | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recStartRef = useRef<number>(0);
  const recTimerRef = useRef<number | null>(null);
  const recWaveformRef = useRef<number[]>([]);
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editing) {
      setText(editing.text);
    }
  }, [editing]);

  useEffect(() => {
    if (recordingMode === 'video-note' && videoPreviewRef.current && recStreamRef.current) {
      videoPreviewRef.current.srcObject = recStreamRef.current;
    }
  }, [recordingMode]);

  const stopRecordingInternal = () => {
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    recorderRef.current = null;
    setRecordingMode('none');
  };

  const startVoiceRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recStreamRef.current = stream;
      recChunksRef.current = [];
      recWaveformRef.current = [];
      setWaveform([]);
      setRecSec(0);
      recStartRef.current = Date.now();

      const analyserCtx = new AudioContext();
      const src = analyserCtx.createMediaStreamSource(stream);
      const analyser = analyserCtx.createAnalyser();
      analyser.fftSize = 128;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const rec = new MediaRecorder(stream, MediaRecorder.isTypeSupported(mime) ? { mimeType: mime } : undefined);
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) recChunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        analyserCtx.close().catch(() => {});
        const blob = new Blob(recChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        const dur = Math.max(1, Math.round((Date.now() - recStartRef.current) / 1000));
        if (blob.size > 200) {
          const sampled =
            recWaveformRef.current.length > 0
              ? recWaveformRef.current.slice(-36)
              : [0.3, 0.6, 0.4, 0.8, 0.5];
          onSendVoiceNote(blob, dur, sampled);
        }
        recStreamRef.current = null;
      };
      rec.start(150);
      recorderRef.current = rec;
      setRecordingMode('voice');
      recTimerRef.current = window.setInterval(() => {
        setRecSec(Math.round((Date.now() - recStartRef.current) / 1000));
        analyser.getByteTimeDomainData(data);
        let max = 0;
        for (let i = 0; i < data.length; i++) {
          max = Math.max(max, Math.abs(((data[i] ?? 128) - 128) / 128));
        }
        const level = Math.min(1, Math.max(0.08, max * 2.4));
        recWaveformRef.current.push(Number(level.toFixed(2)));
        setWaveform(recWaveformRef.current.slice(-28));
      }, 150);
    } catch {
      // mic denied
    }
  };

  const startVideoNoteRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: { width: { ideal: 480 }, height: { ideal: 480 }, facingMode: 'user' },
      });
      recStreamRef.current = stream;
      recChunksRef.current = [];
      setRecSec(0);
      recStartRef.current = Date.now();

      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
        ? 'video/webm;codecs=vp8,opus'
        : 'video/webm';
      const rec = new MediaRecorder(stream, MediaRecorder.isTypeSupported(mime) ? { mimeType: mime } : undefined);
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) recChunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recChunksRef.current, { type: rec.mimeType || 'video/webm' });
        const dur = Math.max(1, Math.round((Date.now() - recStartRef.current) / 1000));
        if (blob.size > 500) {
          onSendVideoNote(blob, dur);
        }
        recStreamRef.current = null;
      };
      rec.start(250);
      recorderRef.current = rec;
      setRecordingMode('video-note');
      recTimerRef.current = window.setInterval(() => {
        setRecSec(Math.round((Date.now() - recStartRef.current) / 1000));
      }, 250);
    } catch {
      // cam denied
    }
  };

  const handleSubmit = (scheduledFor?: number) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (editing) {
      onCommitEdit(editing.id, trimmed);
      setText('');
      onCancelReplyOrEdit();
      return;
    }
    onSendText(trimmed, { silent, scheduledFor });
    setText('');
    setScheduleOpen(false);
    onCancelReplyOrEdit();
  };

  return (
    <div className="pb-safe border-t border-white/10 bg-[#0c1018] px-3 py-2.5">
      {/* Reply / Edit Banner */}
      {(replyTo || editing) && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-violet-500/30 bg-violet-500/10 px-3 py-1.5 text-xs">
          <div className="min-w-0">
            <span className="font-semibold text-violet-300">
              {editing ? 'Editing message' : `Replying to ${replyTo?.senderName}`}
            </span>
            <p className="truncate text-slate-400">
              {editing ? editing.text : replyTo?.text || replyTo?.attachment?.fileName}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (editing) setText('');
              onCancelReplyOrEdit();
            }}
            className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Circular Video-Note Live Preview */}
      {recordingMode === 'video-note' && (
        <div className="mb-2 flex items-center gap-4 rounded-2xl border border-cyan-500/30 bg-cyan-500/10 p-3">
          <video
            ref={videoPreviewRef}
            autoPlay
            muted
            playsInline
            className="h-24 w-24 rounded-full border-2 border-cyan-400 object-cover scale-x-[-1]"
          />
          <div className="flex-1">
            <div className="text-sm font-semibold text-cyan-200">
              Recording Video Note… {recSec}s
            </div>
            <p className="text-[11px] text-slate-400">Unlimited length · E2EE P2P delivery</p>
          </div>
          <button
            type="button"
            onClick={stopRecordingInternal}
            className="flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-500"
          >
            <Square className="h-3.5 w-3.5 fill-current" /> Send
          </button>
        </div>
      )}

      {/* Waveform Voice Recording Bar */}
      {recordingMode === 'voice' && (
        <div className="mb-2 flex items-center gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-500" />
          <div className="flex h-7 flex-1 items-center gap-0.5 overflow-hidden">
            {waveform.map((lvl, idx) => (
              <span
                key={idx}
                className="w-1 rounded-full bg-emerald-300 transition-all"
                style={{ height: `${Math.max(18, Math.round(lvl * 100))}%` }}
              />
            ))}
          </div>
          <span className="font-mono text-xs text-emerald-200">{recSec}s</span>
          <button
            type="button"
            onClick={stopRecordingInternal}
            className="flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
          >
            <Square className="h-3 w-3 fill-current" /> Send
          </button>
        </div>
      )}

      {/* Quick media options row */}
      <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[10px]">
        <button
          type="button"
          onClick={() => setSilent((s) => !s)}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 transition ${
            silent
              ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-500/40'
              : 'bg-white/5 text-slate-400 hover:text-slate-200'
          }`}
          title="Send silently (no notification chime)"
        >
          <BellOff className="h-3 w-3" /> {silent ? 'Silent ON' : 'Silent'}
        </button>
        <button
          type="button"
          onClick={() => setSpoilerMedia((s) => !s)}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 transition ${
            spoilerMedia
              ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-500/40'
              : 'bg-white/5 text-slate-400 hover:text-slate-200'
          }`}
          title="Blur attached media as spoiler"
        >
          {spoilerMedia ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
          Spoiler Media
        </button>
        <div className="inline-flex items-center gap-0.5 rounded-lg bg-white/5 p-0.5">
          <Flame className="mx-1 h-3 w-3 text-amber-400" />
          {SNAP_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setSnapMode(m.id)}
              className={`rounded px-1.5 py-0.5 transition ${
                snapMode === m.id
                  ? 'bg-amber-500/30 font-semibold text-amber-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setScheduleOpen((o) => !o)}
          className="ml-auto inline-flex items-center gap-1 rounded-lg bg-white/5 px-2 py-0.5 text-slate-400 hover:text-slate-200"
          title="Schedule local send"
        >
          <Clock className="h-3 w-3" /> Schedule
        </button>
      </div>

      {scheduleOpen && (
        <div className="mb-2 flex items-center gap-2 rounded-xl border border-cyan-500/25 bg-cyan-500/10 px-3 py-1.5 text-xs">
          <span className="text-cyan-200">Send in</span>
          <input
            type="number"
            min={1}
            max={1440}
            value={scheduleMins}
            onChange={(e) => setScheduleMins(Math.max(1, Number(e.target.value) || 1))}
            className="w-16 rounded border border-white/15 bg-black/40 px-2 py-0.5 text-center text-white"
          />
          <span className="text-cyan-200">min(s)</span>
          <button
            type="button"
            onClick={() => handleSubmit(Date.now() + scheduleMins * 60 * 1000)}
            className="ml-auto rounded-lg bg-cyan-600 px-3 py-1 font-semibold text-white hover:bg-cyan-500"
          >
            Schedule Send
          </button>
        </div>
      )}

      {/* Main composer row */}
      <div className="flex items-end gap-1.5">
        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              onSendFile(file, { spoiler: spoilerMedia, snapMode });
              e.target.value = '';
            }
          }}
        />
        <button
          type="button"
          onClick={onOpenCamera}
          title="Unlimited Camera & Editor (Photo / Video)"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500/25 to-fuchsia-500/25 text-amber-200 ring-1 ring-amber-400/30 hover:from-amber-500/35 hover:to-fuchsia-500/35"
        >
          <Camera className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          title="Send unlimited-size P2P file"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
        >
          <Paperclip className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onOpenPoll}
          title="Create Poll"
          className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white sm:flex"
        >
          <BarChart3 className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onOpenStickers}
          title="Custom Stickers"
          className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white sm:flex"
        >
          <Smile className="h-4 w-4" />
        </button>

        <textarea
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSubmit();
            }
          }}
          placeholder="Message E2EE… (**bold**, `code`, ```block```, ||spoiler||)"
          className="max-h-32 min-h-[40px] flex-1 resize-none rounded-xl border border-white/10 bg-[#070a11] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none"
        />

        {text.trim() ? (
          <button
            type="button"
            onClick={() => handleSubmit()}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-600 text-white shadow-lg shadow-violet-900/40 hover:bg-violet-500"
            title="Send"
          >
            <Send className="h-4 w-4" />
          </button>
        ) : (
          <div className="flex shrink-0 gap-1">
            <button
              type="button"
              onClick={() =>
                recordingMode === 'voice'
                  ? stopRecordingInternal()
                  : void startVoiceRecording()
              }
              title="Record waveform voice note"
              className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                recordingMode === 'voice'
                  ? 'bg-rose-600 text-white'
                  : 'bg-white/5 text-slate-300 hover:bg-white/10 hover:text-emerald-300'
              }`}
            >
              <Mic className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() =>
                recordingMode === 'video-note'
                  ? stopRecordingInternal()
                  : void startVideoNoteRecording()
              }
              title="Record circular video note"
              className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                recordingMode === 'video-note'
                  ? 'bg-rose-600 text-white'
                  : 'bg-white/5 text-slate-300 hover:bg-white/10 hover:text-cyan-300'
              }`}
            >
              <Video className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
