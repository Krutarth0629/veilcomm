import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Clock,
  Download,
  Edit3,
  Eye,
  File as FileIcon,
  Flame,
  Hash,
  Lock,
  Menu,
  Pause,
  Phone,
  Pin,
  Play,
  Reply,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { isStreakExpiringSoon, useApp } from '../store/appStore';
import { RichMessageText } from '../utils/markdown';
import type { AutoDeleteTimer, ChatMessage } from '../types';
import { Composer } from './Composer';

interface ChatPaneProps {
  onOpenMobileMenu: () => void;
  onOpenCamera: () => void;
  onOpenPoll: () => void;
  onOpenStickers: () => void;
  onVerifyPeer: (peerId: string) => void;
  onSwitchToCall: () => void;
}

const QUICK_REACTIONS = ['❤️', '🔥', '😂', '👍', '🎉', '👀'];

const AUTO_DELETE_OPTIONS: Array<{ id: AutoDeleteTimer; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'after-view', label: 'After View' },
  { id: '5m', label: '5 min' },
  { id: '1h', label: '1 hour' },
  { id: '24h', label: '24 hours' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

const MediaAttachmentView: React.FC<{
  msg: ChatMessage;
  onOpenSnap: (url: string, msg: ChatMessage) => void;
}> = ({ msg, onOpenSnap }) => {
  const { loadMediaBlob, exportMediaToDevice, markMessageViewed } = useApp();
  const att = msg.attachment;
  const [url, setUrl] = useState<string | null>(null);
  const [revealedSpoiler, setRevealedSpoiler] = useState(false);
  const [speed, setSpeed] = useState<1 | 1.5 | 2>(1);
  const mediaElRef = useRef<HTMLMediaElement | null>(null);

  useEffect(() => {
    let active = true;
    let objUrl: string | null = null;
    if (att?.localMediaId) {
      loadMediaBlob(att.localMediaId).then((blob) => {
        if (!active || !blob) return;
        objUrl = URL.createObjectURL(blob);
        setUrl(objUrl);
      });
    }
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [att?.localMediaId, loadMediaBlob]);

  useEffect(() => {
    if (mediaElRef.current) {
      mediaElRef.current.playbackRate = speed;
    }
  }, [speed]);

  if (!att) return null;

  const isSnap = att.snapMode && att.snapMode !== 'normal';
  const expiredViewOnce =
    att.snapMode === 'view-once' && att.viewedByMe && att.replayedByMe;

  if (isSnap) {
    return (
      <div className="my-1 flex items-center gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2">
        <Flame className="h-4 w-4 shrink-0 text-amber-400" />
        <div className="min-w-0 flex-1 text-xs">
          <div className="font-semibold text-amber-200">
            {expiredViewOnce
              ? 'Opened Snap'
              : att.snapMode === 'view-once'
                ? att.viewedByMe
                  ? 'Tap for 1x Replay'
                  : 'View-Once Snap'
                : `Timed Snap (${att.snapMode?.replace('timed-', '')}s)`}
          </div>
          <div className="text-[10px] text-amber-300/70">{formatBytes(att.sizeBytes)}</div>
        </div>
        {!expiredViewOnce && url && (
          <button
            type="button"
            onClick={() => {
              const isReplay = Boolean(att.viewedByMe);
              void markMessageViewed(msg.chatId, msg.id, isReplay);
              onOpenSnap(url, msg);
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-xs font-bold text-black hover:bg-amber-400"
          >
            {att.viewedByMe ? <RotateCcw className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
            {att.viewedByMe ? 'Replay' : 'Open'}
          </button>
        )}
      </div>
    );
  }

  const cycleSpeed = () => setSpeed((s) => (s === 1 ? 1.5 : s === 1.5 ? 2 : 1));

  if (att.kind === 'sticker' && url) {
    return <img src={url} alt={att.fileName} className="my-1 h-28 w-28 object-contain" />;
  }

  if (att.kind === 'voice' && url) {
    return (
      <div className="my-1 flex flex-col gap-1.5 rounded-xl border border-white/10 bg-black/30 p-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-6 flex-1 items-center gap-0.5">
            {(att.waveform ?? [0.3, 0.7, 0.4, 0.9, 0.5, 0.6, 0.35, 0.8]).map((lvl, i) => (
              <span
                key={i}
                className="w-1 rounded-full bg-emerald-400/80"
                style={{ height: `${Math.max(20, Math.round(lvl * 100))}%` }}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={cycleSpeed}
            className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300"
          >
            {speed}x
          </button>
        </div>
        <audio
          ref={(el) => {
            mediaElRef.current = el;
          }}
          controls
          src={url}
          className="h-8 w-full max-w-[260px]"
        />
      </div>
    );
  }

  if (att.kind === 'video-note' && url) {
    return (
      <div className="my-1 flex items-end gap-2">
        <video
          ref={(el) => {
            mediaElRef.current = el;
          }}
          src={url}
          controls
          playsInline
          className="h-44 w-44 rounded-full border-2 border-cyan-400/70 bg-black object-cover shadow-lg"
        />
        <button
          type="button"
          onClick={cycleSpeed}
          className="rounded-md bg-cyan-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-300"
        >
          {speed}x
        </button>
      </div>
    );
  }

  if ((att.kind === 'image' || att.kind === 'video') && url) {
    const blurred = att.spoiler && !revealedSpoiler;
    return (
      <div className="group relative my-1 overflow-hidden rounded-xl border border-white/10 bg-black/40">
        {att.kind === 'image' ? (
          <img
            src={url}
            alt={att.fileName}
            className={`max-h-80 max-w-full cursor-pointer object-contain transition ${
              blurred ? 'blur-2xl' : ''
            }`}
            onClick={() => att.spoiler && setRevealedSpoiler((r) => !r)}
          />
        ) : (
          <video
            src={url}
            controls={!blurred}
            playsInline
            className={`max-h-80 max-w-full transition ${blurred ? 'blur-2xl' : ''}`}
          />
        )}
        {blurred && (
          <button
            type="button"
            onClick={() => setRevealedSpoiler(true)}
            className="absolute inset-0 flex items-center justify-center bg-black/40 text-xs font-semibold text-white"
          >
            Tap to reveal spoiler media
          </button>
        )}
        <div className="flex items-center justify-between gap-2 bg-black/60 px-2.5 py-1 text-[10px] text-slate-300">
          <span className="truncate">{att.fileName}</span>
          {att.localMediaId && (
            <button
              type="button"
              onClick={() => void exportMediaToDevice(att.localMediaId!, att.fileName)}
              className="inline-flex shrink-0 items-center gap-1 text-cyan-300 hover:text-cyan-200"
            >
              <Download className="h-3 w-3" /> Save
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="my-1 flex items-center gap-2.5 rounded-xl border border-white/10 bg-black/30 px-3 py-2">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-violet-500/20 text-violet-300">
        <FileIcon className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs font-medium text-white">{att.fileName}</div>
        <div className="flex items-center gap-2 text-[10px] text-slate-400">
          <span>{formatBytes(att.sizeBytes)}</span>
          {att.sha256 && (
            <span className="rounded bg-emerald-500/15 px-1 text-emerald-300">
              SHA-256 ✓
            </span>
          )}
        </div>
      </div>
      {att.localMediaId && (
        <button
          type="button"
          onClick={() => void exportMediaToDevice(att.localMediaId!, att.fileName)}
          className="rounded-lg bg-white/10 p-1.5 text-cyan-300 hover:bg-white/20"
          title="Save to device"
        >
          <Download className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
};

export const ChatPane: React.FC<ChatPaneProps> = ({
  onOpenMobileMenu,
  onOpenCamera,
  onOpenPoll,
  onOpenStickers,
  onVerifyPeer,
  onSwitchToCall,
}) => {
  const {
    identity,
    activeChatId,
    peers,
    textChannels,
    messages,
    transfers,
    activeCall,
    sendTextMessage,
    editMessage,
    deleteMessageForEveryone,
    toggleReaction,
    togglePin,
    votePoll,
    setChatAutoDelete,
    sendMediaFile,
    toggleTransferPause,
    cancelTransfer,
    ringPeer,
    pushToast,
  } = useApp();

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [snapModal, setSnapModal] = useState<{
    url: string;
    msg: ChatMessage;
    countdown: number | null;
  } | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const isSaved = activeChatId === 'saved';
  const isDm = activeChatId.startsWith('dm:');
  const activePeer = isDm ? peers[activeChatId.slice(3)] ?? null : null;
  const activeChannel = activeChatId.startsWith('channel:')
    ? textChannels.find((c) => c.id === activeChatId.slice(8)) ?? null
    : null;

  const autoDeleteTimer: AutoDeleteTimer =
    activePeer?.autoDeleteTimer ?? activeChannel?.autoDeleteTimer ?? 'off';

  const chatMessages = useMemo(() => {
    const list = messages[activeChatId] ?? [];
    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase();
    return list.filter(
      (m) =>
        m.text.toLowerCase().includes(q) ||
        m.senderName.toLowerCase().includes(q) ||
        m.attachment?.fileName.toLowerCase().includes(q),
    );
  }, [activeChatId, messages, searchQuery]);

  const pinnedMessages = useMemo(
    () => (messages[activeChatId] ?? []).filter((m) => m.pinned && !m.deletedForEveryone),
    [activeChatId, messages],
  );

  const activeTransfers = useMemo(
    () =>
      Object.values(transfers).filter(
        (t) => t.chatId === activeChatId && t.status !== 'done',
      ),
    [activeChatId, transfers],
  );

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages.length, activeChatId]);

  useEffect(() => {
    if (!snapModal || snapModal.countdown === null) return;
    if (snapModal.countdown <= 0) {
      setSnapModal(null);
      return;
    }
    const t = window.setTimeout(() => {
      setSnapModal((s) => (s && s.countdown !== null ? { ...s, countdown: s.countdown - 1 } : null));
    }, 1000);
    return () => window.clearTimeout(t);
  }, [snapModal]);

  const handleOpenSnap = (url: string, msg: ChatMessage) => {
    const mode = msg.attachment?.snapMode;
    const countdown =
      mode === 'timed-3'
        ? 3
        : mode === 'timed-5'
          ? 5
          : mode === 'timed-10'
            ? 10
            : null;
    setSnapModal({ url, msg, countdown });
  };

  const title = isSaved
    ? 'Saved Messages'
    : activePeer
      ? activePeer.identity.displayName
      : activeChannel
        ? `#${activeChannel.name}`
        : activeChatId;

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-[#090c14]">
      {/* Header */}
      <header className="pt-safe flex items-center justify-between gap-2 border-b border-white/10 bg-[#0c1018]/95 px-3 py-2.5 backdrop-blur">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 md:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/5 text-violet-300">
            {isSaved ? (
              <Bookmark className="h-4 w-4" />
            ) : activePeer ? (
              <span className="text-xs font-bold">
                {activePeer.identity.displayName.slice(0, 2).toUpperCase()}
              </span>
            ) : (
              <Hash className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-sm font-bold text-white">{title}</h2>
              {activePeer?.verified && (
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              )}
              {activePeer && activePeer.streakCount > 0 && (
                <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                  🔥 {activePeer.streakCount}
                  {isStreakExpiringSoon(activePeer) ? ' ⏳' : ''}
                </span>
              )}
              <span className="hidden items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300 sm:inline-flex">
                <Lock className="h-2.5 w-2.5" /> E2EE
              </span>
            </div>
            <p className="truncate text-[11px] text-slate-400">
              {isSaved
                ? 'Private device-encrypted notes & files'
                : activePeer
                  ? activePeer.online
                    ? 'Online · Double-ratchet XChaCha20'
                    : 'Offline · Encrypted local history'
                  : activeChannel?.description ?? 'Private E2EE group channel'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!isSaved && (
            <label className="hidden items-center gap-1 rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-[10px] text-slate-300 sm:flex">
              <Clock className="h-3 w-3 text-cyan-400" />
              <select
                value={autoDeleteTimer}
                onChange={(e) =>
                  void setChatAutoDelete(activeChatId, e.target.value as AutoDeleteTimer)
                }
                className="bg-transparent text-slate-200 focus:outline-none"
                title="Per-chat auto-delete timer"
              >
                {AUTO_DELETE_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id} className="bg-[#0c1018]">
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            onClick={() => setSearchOpen((o) => !o)}
            title="Search local encrypted messages"
            className={`rounded-lg p-2 ${searchOpen ? 'bg-violet-500/25 text-violet-200' : 'text-slate-400 hover:bg-white/10 hover:text-white'}`}
          >
            <Search className="h-4 w-4" />
          </button>
          {activePeer && (
            <>
              <button
                type="button"
                onClick={() => onVerifyPeer(activePeer.identity.peerId)}
                title="Verify safety number & QR"
                className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-emerald-300"
              >
                <ShieldCheck className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  void ringPeer(activePeer.identity.peerId, false);
                  onSwitchToCall();
                }}
                title="Voice Call"
                className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-emerald-300"
              >
                <Phone className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  void ringPeer(activePeer.identity.peerId, true);
                  onSwitchToCall();
                }}
                title="Video Call"
                className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-cyan-300"
              >
                <Video className="h-4 w-4" />
              </button>
            </>
          )}
          {activeCall && (
            <button
              type="button"
              onClick={onSwitchToCall}
              className="ml-1 rounded-lg bg-emerald-600/30 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 ring-1 ring-emerald-500/40 hover:bg-emerald-600/40"
            >
              Return to Call
            </button>
          )}
        </div>
      </header>

      {/* Search Bar */}
      {searchOpen && (
        <div className="flex items-center gap-2 border-b border-white/10 bg-[#0b0f17] px-3 py-2">
          <Search className="h-3.5 w-3.5 text-slate-500" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search encrypted messages locally…"
            autoFocus
            className="flex-1 bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-slate-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Pinned Banner */}
      {pinnedMessages.length > 0 && (
        <div className="flex items-center gap-2 border-b border-violet-500/20 bg-violet-500/10 px-4 py-1.5 text-xs text-violet-200">
          <Pin className="h-3.5 w-3.5 shrink-0 text-violet-300" />
          <span className="truncate font-medium">
            Pinned: {pinnedMessages[pinnedMessages.length - 1]?.text || pinnedMessages[pinnedMessages.length - 1]?.attachment?.fileName}
          </span>
          <span className="ml-auto text-[10px] text-violet-300/70">
            {pinnedMessages.length}
          </span>
        </div>
      )}

      {/* Active P2P File Transfers */}
      {activeTransfers.length > 0 && (
        <div className="space-y-1.5 border-b border-white/10 bg-[#0a0f18] px-3 py-2">
          {activeTransfers.map((tr) => {
            const pct =
              tr.totalBytes > 0
                ? Math.min(100, Math.round((tr.transferredBytes / tr.totalBytes) * 100))
                : 0;
            return (
              <div
                key={tr.transferId}
                className="rounded-xl border border-cyan-500/25 bg-cyan-500/10 px-3 py-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-cyan-100">
                    {tr.direction === 'send' ? 'Sending' : 'Receiving'} {tr.fileName}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[10px] text-cyan-200">{pct}%</span>
                    {tr.direction === 'send' && (
                      <button
                        type="button"
                        onClick={() => toggleTransferPause(tr.transferId)}
                        className="rounded bg-white/10 p-1 text-white hover:bg-white/20"
                        title={tr.paused ? 'Resume' : 'Pause'}
                      >
                        {tr.paused ? (
                          <Play className="h-3 w-3" />
                        ) : (
                          <Pause className="h-3 w-3" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => cancelTransfer(tr.transferId)}
                      className="rounded bg-white/10 p-1 text-rose-300 hover:bg-rose-500/20"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-black/40">
                  <div
                    className="h-full bg-gradient-to-r from-violet-500 to-cyan-400 transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="mt-1 flex justify-between text-[10px] text-slate-400">
                  <span>
                    {formatBytes(tr.transferredBytes)} / {formatBytes(tr.totalBytes)}
                  </span>
                  <span>
                    {tr.status === 'error'
                      ? tr.error ?? 'Error'
                      : tr.status === 'verifying'
                        ? 'Verifying SHA-256…'
                        : tr.paused
                          ? 'Paused'
                          : 'E2EE DataChannel'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Messages List */}
      <div className="flex-1 overflow-y-auto px-3 py-4 sm:px-5 space-y-2.5">
        {chatMessages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center">
            <div className="max-w-sm">
              <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-500/15 text-violet-300">
                <Lock className="h-6 w-6" />
              </div>
              <h3 className="text-sm font-semibold text-white">{title}</h3>
              <p className="mt-1 text-xs text-slate-400">
                Messages, files, voice notes, video notes, and polls are end-to-end encrypted with X25519 + XChaCha20-Poly1305 and stored only on your devices.
              </p>
            </div>
          </div>
        ) : (
          chatMessages.map((m) => {
            const isMine = m.senderPeerId === identity?.peerId;
            const quoted = m.replyToId
              ? (messages[activeChatId] ?? []).find((x) => x.id === m.replyToId)
              : undefined;
            const reactionEntries = Object.entries(m.reactions).filter(
              ([, users]) => users.length > 0,
            );
            const totalPollVotes = m.poll
              ? m.poll.options.reduce((sum, o) => sum + o.votes.length, 0)
              : 0;

            return (
              <div
                key={m.id}
                className={`group flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`relative max-w-[85%] rounded-2xl border px-3.5 py-2 sm:max-w-[70%] ${
                    m.deletedForEveryone
                      ? 'border-white/5 bg-white/[0.02] italic text-slate-500'
                      : isMine
                        ? 'border-violet-500/30 bg-violet-600/20 text-white'
                        : 'border-white/10 bg-[#121826] text-slate-100'
                  }`}
                >
                  {!isMine && !isDm && (
                    <div className="mb-0.5 text-[11px] font-semibold text-cyan-300">
                      {m.senderName}
                    </div>
                  )}

                  {quoted && (
                    <div className="mb-1.5 rounded-lg border-l-2 border-violet-400 bg-black/30 px-2 py-1 text-[11px] text-slate-400">
                      <span className="font-semibold text-violet-300">{quoted.senderName}: </span>
                      <span className="truncate">
                        {quoted.text || quoted.attachment?.fileName || 'Attachment'}
                      </span>
                    </div>
                  )}

                  {m.attachment && !m.deletedForEveryone && (
                    <MediaAttachmentView msg={m} onOpenSnap={handleOpenSnap} />
                  )}

                  {m.poll && !m.deletedForEveryone && (
                    <div className="my-1 min-w-[220px] space-y-1.5">
                      <div className="text-xs font-semibold text-white">{m.poll.question}</div>
                      {m.poll.options.map((opt) => {
                        const pct =
                          totalPollVotes > 0
                            ? Math.round((opt.votes.length / totalPollVotes) * 100)
                            : 0;
                        const votedByMe = opt.votes.includes(identity?.peerId ?? '');
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => void votePoll(activeChatId, m.id, opt.id)}
                            className={`relative w-full overflow-hidden rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                              votedByMe
                                ? 'border-violet-400 bg-violet-500/20 text-white'
                                : 'border-white/10 bg-black/30 text-slate-200 hover:bg-white/5'
                            }`}
                          >
                            <div
                              className="absolute inset-y-0 left-0 bg-violet-500/25 transition-all"
                              style={{ width: `${pct}%` }}
                            />
                            <div className="relative flex justify-between gap-2">
                              <span>{opt.text}</span>
                              <span className="font-mono text-[10px] text-slate-300">
                                {opt.votes.length} ({pct}%)
                              </span>
                            </div>
                          </button>
                        );
                      })}
                      <div className="text-[10px] text-slate-400">
                        {totalPollVotes} vote{totalPollVotes === 1 ? '' : 's'} ·{' '}
                        {m.poll.multiChoice ? 'Multiple choice' : 'Single choice'}
                      </div>
                    </div>
                  )}

                  {m.text && !m.deletedForEveryone && <RichMessageText text={m.text} />}
                  {m.deletedForEveryone && <span className="text-xs">{m.text}</span>}

                  <div className="mt-1 flex items-center justify-end gap-1.5 text-[10px] text-slate-400">
                    {m.pinned && <Pin className="h-2.5 w-2.5 text-violet-300" />}
                    {m.silent && <span>silent</span>}
                    {m.status === 'scheduled' && m.scheduledFor && (
                      <span className="text-cyan-300">
                        sched {new Date(m.scheduledFor).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                    {m.editedAt && <span>edited</span>}
                    {m.expiresAt && <Clock className="h-2.5 w-2.5 text-amber-400" />}
                    {m.transport === 'p2p-dc' && (
                      <span className="text-emerald-400/80">P2P</span>
                    )}
                    <span>
                      {new Date(m.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>

                  {/* Hover Action Bar */}
                  {!m.deletedForEveryone && (
                    <div
                      className={`absolute -top-7 z-10 hidden items-center gap-0.5 rounded-lg border border-white/10 bg-[#0b0f18] p-0.5 shadow-xl group-hover:flex ${
                        isMine ? 'right-0' : 'left-0'
                      }`}
                    >
                      {QUICK_REACTIONS.slice(0, 4).map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => void toggleReaction(activeChatId, m.id, emoji)}
                          className="rounded px-1 py-0.5 text-xs hover:bg-white/10"
                        >
                          {emoji}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setReplyTo(m)}
                        title="Reply"
                        className="rounded p-1 text-slate-300 hover:bg-white/10"
                      >
                        <Reply className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void togglePin(activeChatId, m.id)}
                        title="Pin"
                        className="rounded p-1 text-slate-300 hover:bg-white/10"
                      >
                        <Pin className="h-3 w-3" />
                      </button>
                      {isMine && m.text && (
                        <button
                          type="button"
                          onClick={() => setEditing(m)}
                          title="Edit"
                          className="rounded p-1 text-slate-300 hover:bg-white/10"
                        >
                          <Edit3 className="h-3 w-3" />
                        </button>
                      )}
                      {isMine && (
                        <button
                          type="button"
                          onClick={() => void deleteMessageForEveryone(activeChatId, m.id)}
                          title="Delete for everyone"
                          className="rounded p-1 text-rose-400 hover:bg-rose-500/20"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {reactionEntries.length > 0 && (
                  <div className="mt-0.5 flex flex-wrap gap-1 px-1">
                    {reactionEntries.map(([emoji, users]) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => void toggleReaction(activeChatId, m.id, emoji)}
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition ${
                          users.includes(identity?.peerId ?? '')
                            ? 'border-violet-400/50 bg-violet-500/25 text-white'
                            : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        <span>{emoji}</span>
                        <span className="font-mono text-[10px]">{users.length}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <Composer
        chatId={activeChatId}
        replyTo={replyTo}
        editing={editing}
        onCancelReplyOrEdit={() => {
          setReplyTo(null);
          setEditing(null);
        }}
        onSendText={(text, opts) =>
          void sendTextMessage({
            chatId: activeChatId,
            text,
            replyToId: replyTo?.id,
            silent: opts.silent,
            scheduledFor: opts.scheduledFor,
          })
        }
        onCommitEdit={(msgId, newText) => void editMessage(activeChatId, msgId, newText)}
        onSendFile={(file, opts) => {
          const kind = file.type.startsWith('image/')
            ? 'image'
            : file.type.startsWith('video/')
              ? 'video'
              : 'file';
          void sendMediaFile({
            chatId: activeChatId,
            blob: file,
            fileName: file.name,
            kind,
            spoiler: opts.spoiler,
            snapMode: opts.snapMode,
          });
        }}
        onSendVoiceNote={(blob, durationSec, waveform) =>
          void sendMediaFile({
            chatId: activeChatId,
            blob,
            fileName: `voice-${Date.now()}.webm`,
            kind: 'voice',
            durationSec,
            waveform,
          })
        }
        onSendVideoNote={(blob, durationSec) =>
          void sendMediaFile({
            chatId: activeChatId,
            blob,
            fileName: `videonote-${Date.now()}.webm`,
            kind: 'video-note',
            durationSec,
          })
        }
        onOpenCamera={onOpenCamera}
        onOpenPoll={onOpenPoll}
        onOpenStickers={onOpenStickers}
      />

      {/* Ephemeral Snap Viewer Modal */}
      {snapModal && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/95 p-4">
          <div className="mb-3 flex w-full max-w-lg items-center justify-between text-white">
            <span className="text-sm font-semibold">
              {snapModal.msg.senderName} ·{' '}
              {snapModal.countdown !== null ? `${snapModal.countdown}s` : 'View-Once Snap'}
            </span>
            <button
              type="button"
              onClick={() => {
                setSnapModal(null);
                pushToast('Snap closed', 'info');
              }}
              className="rounded-lg bg-white/10 p-2 hover:bg-white/20"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {snapModal.msg.attachment?.kind === 'video' ? (
            <video
              src={snapModal.url}
              autoPlay
              controls
              playsInline
              className="max-h-[80vh] max-w-full rounded-2xl"
            />
          ) : (
            <img
              src={snapModal.url}
              alt="Snap"
              className="max-h-[80vh] max-w-full rounded-2xl object-contain"
            />
          )}
        </div>
      )}
    </div>
  );
};
