import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Download,
  PenTool,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Type,
  Video,
  X,
} from 'lucide-react';
import type { StoredMediaMeta } from '@veilcomm/crypto';
import { useApp } from '../store/appStore';
import type { SnapMode } from '../types';

interface CameraEditorModalProps {
  open: boolean;
  onClose: () => void;
}

const FILTERS = [
  { id: 'none', label: 'Normal', css: 'none' },
  { id: 'vivid', label: 'Vivid', css: 'contrast(1.18) saturate(1.45)' },
  { id: 'mono', label: 'Mono', css: 'grayscale(1) contrast(1.15)' },
  { id: 'warm', label: 'Warm', css: 'sepia(0.35) saturate(1.25) brightness(1.05)' },
  { id: 'cyber', label: 'Cyber', css: 'hue-rotate(190deg) saturate(1.5) contrast(1.1)' },
  { id: 'noir', label: 'Noir', css: 'grayscale(1) contrast(1.5) brightness(0.9)' },
];

const EMOJI_STICKERS = ['🔥', '😂', '❤️', '🚀', '🛡️', '⚡', '🎉', '✨'];

/**
 * Full-screen Unlimited-Length Video & Unlimited Photo Capture + Built-in Editor.
 * - Video chunks stream directly into OPFS / IndexedDB via `mediaStore.appendChunk()`
 *   so recordings have NO artificial duration cap and never exhaust RAM.
 * - Includes freehand doodle drawing, text captions, emoji stickers, and filters.
 * - One-click Save to Device / Local Gallery, Send to Active Chat, or Post to 24h Story.
 */
export const CameraEditorModal: React.FC<CameraEditorModalProps> = ({ open, onClose }) => {
  const {
    activeChatId,
    mediaStore,
    sendMediaFile,
    saveToLocalGallery,
    exportMediaToDevice,
    postStory,
    pushToast,
  } = useApp();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordMetaRef = useRef<StoredMediaMeta | null>(null);
  const writeChainRef = useRef<Promise<void>>(Promise.resolve());
  const recTimerRef = useRef<number | null>(null);

  const [mode, setMode] = useState<'camera' | 'edit-photo' | 'edit-video'>('camera');
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [filterCss, setFilterCss] = useState('none');
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [capturedMediaId, setCapturedMediaId] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [drawColor, setDrawColor] = useState('#22d3ee');
  const [drawEnabled, setDrawEnabled] = useState(true);
  const [stickers, setStickers] = useState<Array<{ emoji: string; x: number; y: number }>>([]);
  const [snapMode, setSnapMode] = useState<SnapMode>('normal');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const drawingRef = useRef(false);

  const stopCamera = () => {
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      if (capturedUrl) URL.revokeObjectURL(capturedUrl);
      setCapturedUrl(null);
      setCapturedBlob(null);
      setCapturedMediaId(null);
      setMode('camera');
      setCaption('');
      setStickers([]);
      setRecording(false);
      setRecSec(0);
      return;
    }

    let cancelled = false;
    setCameraError(null);
    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true,
      })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = s;
        if (videoRef.current) {
          videoRef.current.srcObject = s;
        }
      })
      .catch(() => {
        setCameraError('Camera/mic access unavailable. Check device permissions.');
      });

    return () => {
      cancelled = true;
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, facing]);

  if (!open) return null;

  const capturePhoto = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.filter = filterCss;
    if (facing === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) return;
      if (capturedUrl) URL.revokeObjectURL(capturedUrl);
      setCapturedBlob(blob);
      setCapturedUrl(URL.createObjectURL(blob));
      setCapturedMediaId(null);
      setMode('edit-photo');
    }, 'image/png');
  };

  const startUnlimitedVideo = async () => {
    const stream = streamRef.current;
    if (!stream || !mediaStore) return;
    const mediaId = `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
      ? 'video/webm;codecs=vp8,opus'
      : 'video/webm';
    const meta = await mediaStore.beginStream(
      mediaId,
      mime,
      `veilcomm-video-${Date.now()}.webm`,
    );
    recordMetaRef.current = meta;
    writeChainRef.current = Promise.resolve();

    const rec = new MediaRecorder(
      stream,
      MediaRecorder.isTypeSupported(mime) ? { mimeType: mime } : undefined,
    );

    // Stream EVERY chunk straight to encrypted OPFS / IndexedDB — zero RAM limit, unlimited duration!
    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0 && recordMetaRef.current) {
        const blobChunk = ev.data;
        writeChainRef.current = writeChainRef.current.then(async () => {
          const bytes = new Uint8Array(await blobChunk.arrayBuffer());
          if (recordMetaRef.current && mediaStore) {
            recordMetaRef.current = await mediaStore.appendChunk(
              recordMetaRef.current,
              bytes,
            );
          }
        });
      }
    };

    rec.onstop = async () => {
      await writeChainRef.current;
      const finalBlob = await mediaStore.readAsBlob(mediaId);
      if (finalBlob) {
        if (capturedUrl) URL.revokeObjectURL(capturedUrl);
        setCapturedBlob(finalBlob);
        setCapturedUrl(URL.createObjectURL(finalBlob));
        setCapturedMediaId(mediaId);
        setMode('edit-video');
      }
      setRecording(false);
    };

    rec.start(1000); // Flush to OPFS/IDB every 1 second
    recorderRef.current = rec;
    setRecording(true);
    setRecSec(0);
    const start = Date.now();
    recTimerRef.current = window.setInterval(() => {
      setRecSec(Math.round((Date.now() - start) / 1000));
    }, 500);
  };

  const stopUnlimitedVideo = () => {
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const renderEditedPhotoBlob = async (): Promise<Blob | null> => {
    if (!capturedUrl) return capturedBlob;
    if (mode !== 'edit-photo') return capturedBlob;

    const img = new Image();
    img.src = capturedUrl;
    await new Promise<void>((res) => {
      img.onload = () => res();
      img.onerror = () => res();
    });
    const out = document.createElement('canvas');
    out.width = img.naturalWidth || 1280;
    out.height = img.naturalHeight || 720;
    const ctx = out.getContext('2d');
    if (!ctx) return capturedBlob;
    ctx.drawImage(img, 0, 0, out.width, out.height);

    // Composite freehand doodle layer
    if (drawCanvasRef.current) {
      ctx.drawImage(drawCanvasRef.current, 0, 0, out.width, out.height);
    }
    // Composite stickers
    ctx.font = `${Math.round(out.height * 0.1)}px sans-serif`;
    ctx.textAlign = 'center';
    for (const s of stickers) {
      ctx.fillText(s.emoji, s.x * out.width, s.y * out.height);
    }
    // Composite caption bar
    if (caption.trim()) {
      const barH = Math.max(54, Math.round(out.height * 0.1));
      ctx.fillStyle = 'rgba(0,0,0,0.58)';
      ctx.fillRect(0, out.height * 0.72 - barH / 2, out.width, barH);
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${Math.round(barH * 0.48)}px sans-serif`;
      ctx.fillText(caption.trim(), out.width / 2, out.height * 0.72 + barH * 0.16);
    }
    return new Promise((res) => out.toBlob((b) => res(b), 'image/png'));
  };

  const handlePointer = (e: React.PointerEvent<HTMLCanvasElement>, start: boolean) => {
    if (!drawEnabled) return;
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.strokeStyle = drawColor;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (start) {
      drawingRef.current = true;
      ctx.beginPath();
      ctx.moveTo(x, y);
    } else if (drawingRef.current) {
      ctx.lineTo(x, y);
      ctx.stroke();
    }
  };

  const handleSaveOnly = async () => {
    const blob = await renderEditedPhotoBlob();
    if (!blob) return;
    const isPhoto = mode === 'edit-photo';
    const fileName = `veilcomm-${Date.now()}.${isPhoto ? 'png' : 'webm'}`;
    const item = await saveToLocalGallery({
      blob,
      fileName,
      kind: isPhoto ? 'photo' : 'video',
      durationSec: isPhoto ? undefined : recSec,
      caption,
      existingMediaId: !isPhoto && capturedMediaId ? capturedMediaId : undefined,
    });
    if (item) {
      await exportMediaToDevice(item.mediaId, fileName);
    }
  };

  const handleSendToChat = async () => {
    const blob = await renderEditedPhotoBlob();
    if (!blob) return;
    const isPhoto = mode === 'edit-photo';
    await sendMediaFile({
      chatId: activeChatId,
      blob,
      fileName: `veilcomm-${Date.now()}.${isPhoto ? 'png' : 'webm'}`,
      kind: isPhoto ? 'image' : 'video',
      caption,
      durationSec: isPhoto ? undefined : recSec,
      snapMode,
      saveToGallery: true,
    });
    onClose();
  };

  const handlePostStory = async () => {
    const blob = await renderEditedPhotoBlob();
    if (!blob) return;
    const isPhoto = mode === 'edit-photo';
    await postStory({
      kind: isPhoto ? 'image' : 'video',
      text: caption,
      blob,
      fileName: `story-${Date.now()}.${isPhoto ? 'png' : 'webm'}`,
    });
    onClose();
  };

  const fmtTime = (s: number) =>
    `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      {/* Top Bar */}
      <div className="pt-safe flex items-center justify-between bg-black/70 px-4 py-3 backdrop-blur">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Sparkles className="h-4 w-4 text-amber-400" />
          <span>
            {mode === 'camera'
              ? recording
                ? `REC ${fmtTime(recSec)} · Streaming to OPFS/Disk (No limit)`
                : 'Unlimited Capture Camera'
              : mode === 'edit-photo'
                ? 'Photo Editor'
                : `Video Preview (${fmtTime(recSec)})`}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {mode === 'camera' && !recording && (
            <button
              type="button"
              onClick={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))}
              className="rounded-lg bg-white/10 px-2.5 py-1.5 text-xs hover:bg-white/20"
            >
              Flip
            </button>
          )}
          {mode !== 'camera' && (
            <button
              type="button"
              onClick={() => {
                setMode('camera');
                setStickers([]);
                setCaption('');
                if (drawCanvasRef.current) {
                  drawCanvasRef.current
                    .getContext('2d')
                    ?.clearRect(0, 0, drawCanvasRef.current.width, drawCanvasRef.current.height);
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs hover:bg-white/20"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Retake
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-white/10 p-1.5 hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Main Viewport */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-[#050609]">
        {cameraError ? (
          <div className="p-6 text-center text-sm text-rose-300">{cameraError}</div>
        ) : mode === 'camera' ? (
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            style={{ filter: filterCss }}
            className={`max-h-full max-w-full object-contain ${facing === 'user' ? 'scale-x-[-1]' : ''}`}
          />
        ) : mode === 'edit-photo' && capturedUrl ? (
          <div className="relative max-h-full max-w-full">
            <img
              src={capturedUrl}
              alt="Captured"
              className="max-h-[70vh] max-w-full select-none object-contain"
            />
            <canvas
              ref={drawCanvasRef}
              width={960}
              height={720}
              onPointerDown={(e) => handlePointer(e, true)}
              onPointerMove={(e) => handlePointer(e, false)}
              onPointerUp={() => { drawingRef.current = false; }}
              onPointerLeave={() => { drawingRef.current = false; }}
              className={`absolute inset-0 h-full w-full touch-none ${
                drawEnabled ? 'cursor-crosshair' : 'pointer-events-none'
              }`}
            />
            {stickers.map((s, i) => (
              <span
                key={i}
                style={{ left: `${s.x * 100}%`, top: `${s.y * 100}%` }}
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 text-4xl drop-shadow"
              >
                {s.emoji}
              </span>
            ))}
            {caption && (
              <div className="pointer-events-none absolute inset-x-0 bottom-[22%] bg-black/60 py-2 text-center text-lg font-bold text-white">
                {caption}
              </div>
            )}
          </div>
        ) : mode === 'edit-video' && capturedUrl ? (
          <video
            src={capturedUrl}
            controls
            autoPlay
            playsInline
            style={{ filter: filterCss }}
            className="max-h-[70vh] max-w-full rounded-xl"
          />
        ) : null}
      </div>

      {/* Controls Footer */}
      <div className="pb-safe space-y-3 border-t border-white/10 bg-[#0b0e16] px-4 py-3">
        {/* Filter chips */}
        {mode === 'camera' && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterCss(f.css)}
                className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${
                  filterCss === f.css
                    ? 'bg-violet-600 text-white'
                    : 'bg-white/10 text-slate-300 hover:bg-white/15'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}

        {/* Editor tools */}
        {mode !== 'camera' && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {mode === 'edit-photo' && (
                <>
                  <button
                    type="button"
                    onClick={() => setDrawEnabled((d) => !d)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs ${
                      drawEnabled ? 'bg-cyan-500/25 text-cyan-200' : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    <PenTool className="h-3.5 w-3.5" /> Doodle
                  </button>
                  {['#22d3ee', '#f43f5e', '#facc15', '#34d399', '#ffffff'].map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setDrawColor(c)}
                      style={{ backgroundColor: c }}
                      className={`h-5 w-5 rounded-full border-2 ${
                        drawColor === c ? 'border-white scale-110' : 'border-transparent'
                      }`}
                    />
                  ))}
                  <div className="flex items-center gap-1">
                    {EMOJI_STICKERS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() =>
                          setStickers((prev) => [
                            ...prev,
                            {
                              emoji: em,
                              x: 0.2 + Math.random() * 0.6,
                              y: 0.2 + Math.random() * 0.5,
                            },
                          ])
                        }
                        className="rounded px-1 text-base hover:bg-white/10"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-1 items-center gap-2 rounded-xl border border-white/10 bg-black/40 px-3 py-1.5">
                <Type className="h-3.5 w-3.5 text-slate-400" />
                <input
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="Add caption text…"
                  className="flex-1 bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none"
                />
              </div>
              <select
                value={snapMode}
                onChange={(e) => setSnapMode(e.target.value as SnapMode)}
                className="rounded-xl border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-amber-200 focus:outline-none"
              >
                <option value="normal" className="bg-[#0b0e16]">Normal</option>
                <option value="view-once" className="bg-[#0b0e16]">View Once</option>
                <option value="timed-3" className="bg-[#0b0e16]">3s Snap</option>
                <option value="timed-5" className="bg-[#0b0e16]">5s Snap</option>
                <option value="timed-10" className="bg-[#0b0e16]">10s Snap</option>
              </select>
            </div>
          </div>
        )}

        {/* Shutter / Action buttons */}
        {mode === 'camera' ? (
          <div className="flex items-center justify-center gap-6 py-1">
            {!recording && (
              <button
                type="button"
                onClick={capturePhoto}
                className="flex h-16 w-16 items-center justify-center rounded-full border-4 border-white bg-white/20 text-white hover:bg-white/30"
                title="Take Photo (unlimited count)"
              >
                <Camera className="h-6 w-6" />
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                recording ? stopUnlimitedVideo() : void startUnlimitedVideo()
              }
              className={`flex h-16 items-center justify-center gap-2 rounded-full border-4 px-5 font-semibold text-white transition ${
                recording
                  ? 'border-rose-400 bg-rose-600 hover:bg-rose-500'
                  : 'border-rose-500/70 bg-rose-600/30 hover:bg-rose-600/50'
              }`}
              title="Record Unlimited-Length Video"
            >
              {recording ? (
                <>
                  <Square className="h-5 w-5 fill-current" /> Stop ({fmtTime(recSec)})
                </>
              ) : (
                <>
                  <Video className="h-5 w-5" /> Record Video
                </>
              )}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                void handleSaveOnly();
                pushToast('Exported to device & Local Gallery', 'success');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20"
            >
              <Download className="h-4 w-4 text-cyan-300" /> Save to Device
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handlePostStory()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-fuchsia-600 px-4 py-2 text-xs font-semibold text-white hover:bg-fuchsia-500"
              >
                <Sparkles className="h-4 w-4" /> 24h Story
              </button>
              <button
                type="button"
                onClick={() => void handleSendToChat()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500"
              >
                <Send className="h-4 w-4" /> Send to Chat
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
