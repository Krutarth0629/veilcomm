import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  Hash,
  Headphones,
  HeadphoneOff,
  Images,
  Lock,
  Mic,
  MicOff,
  MonitorUp,
  Phone,
  PhoneOff,
  Plus,
  Settings,
  Shield,
  ShieldCheck,
  UserPlus,
  Video,
  VideoOff,
  Volume2,
  X,
} from 'lucide-react';
import { isStreakExpiringSoon, useApp } from '../store/appStore';
import type { ChatFolder } from '../types';

interface SidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenInvite: () => void;
  onOpenNetwork: () => void;
  onOpenGallery: () => void;
  onOpenStory: (storyId: string | 'new') => void;
  onVerifyPeer: (peerId: string) => void;
}

const FOLDERS: Array<{ id: ChatFolder; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'dms', label: 'DMs' },
  { id: 'groups', label: 'Groups' },
  { id: 'unread', label: 'Unread' },
];

export const Sidebar: React.FC<SidebarProps> = ({
  mobileOpen,
  onCloseMobile,
  onOpenInvite,
  onOpenNetwork,
  onOpenGallery,
  onOpenStory,
  onVerifyPeer,
}) => {
  const {
    identity,
    signalingStatus,
    network,
    peers,
    textChannels,
    voiceChannels,
    activeChatId,
    activeFolder,
    unread,
    stories,
    activeCall,
    telemetry,
    localSpeaking,
    setActiveChatId,
    setActiveFolder,
    createTextChannel,
    createVoiceChannel,
    joinVoiceChannel,
    leaveVoiceChannel,
    toggleMute,
    toggleDeafen,
    toggleCamera,
    toggleScreenShare,
    ringPeer,
    lockVault,
  } = useApp();

  const [newTextName, setNewTextName] = useState('');
  const [addingText, setAddingText] = useState(false);
  const [newVcName, setNewVcName] = useState('');
  const [addingVc, setAddingVc] = useState(false);

  const peerList = useMemo(
    () =>
      Object.values(peers).sort((a, b) => {
        if (a.online !== b.online) return a.online ? -1 : 1;
        return b.lastSeenAt - a.lastSeenAt;
      }),
    [peers],
  );

  // Best active telemetry summary for bottom Voice Control Bar
  const activeTelemetry = useMemo(() => {
    const vals = Object.values(telemetry);
    if (vals.length === 0) return null;
    const withRtt = vals.find((v) => v.rttMs !== null);
    return withRtt ?? vals[0] ?? null;
  }, [telemetry]);

  // Unique story authors (latest story per author)
  const storyBubbles = useMemo(() => {
    const byAuthor = new Map<string, (typeof stories)[number]>();
    for (const s of stories) {
      if (!byAuthor.has(s.authorPeerId)) byAuthor.set(s.authorPeerId, s);
    }
    return Array.from(byAuthor.values());
  }, [stories]);

  const showGroups = activeFolder === 'all' || activeFolder === 'groups' || activeFolder === 'unread';
  const showDms = activeFolder === 'all' || activeFolder === 'dms' || activeFolder === 'unread';

  const filteredChannels = textChannels.filter((c) => {
    if (activeFolder === 'unread') return (unread[`channel:${c.id}`] ?? 0) > 0;
    return true;
  });

  const filteredPeers = peerList.filter((p) => {
    if (activeFolder === 'unread') return (unread[`dm:${p.identity.peerId}`] ?? 0) > 0;
    return true;
  });

  const selectChat = (chatId: string) => {
    setActiveChatId(chatId);
    onCloseMobile();
  };

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm md:hidden"
          onClick={onCloseMobile}
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-[280px] shrink-0 flex-col border-r border-white/10 bg-[#0c1018] transition-transform duration-200 md:static md:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Header */}
        <div className="pt-safe flex items-center justify-between border-b border-white/10 px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-cyan-500">
              <Shield className="h-4 w-4 text-white" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-bold text-white">
                {network.roomName}
              </div>
              <div className="flex items-center gap-1.5 text-[10px]">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    signalingStatus === 'open'
                      ? 'bg-emerald-400'
                      : signalingStatus === 'connecting'
                        ? 'bg-amber-400 animate-pulse'
                        : 'bg-rose-400'
                  }`}
                />
                <span className="truncate text-slate-400">
                  {signalingStatus === 'open'
                    ? network.iceTransportPolicy === 'relay'
                      ? 'Connected · IP Hidden'
                      : 'Connected · Direct P2P'
                    : signalingStatus === 'connecting'
                      ? 'Connecting…'
                      : 'Offline (local mode)'}
                </span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onOpenInvite}
              title="Invite peer (signed link)"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-cyan-300"
            >
              <UserPlus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onCloseMobile}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 md:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 24h Stories bar */}
        <div className="border-b border-white/10 px-3 py-2.5">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              24h Stories (P2P)
            </span>
            <span className="text-[10px] text-slate-500">{stories.length} active</span>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => onOpenStory('new')}
              className="flex shrink-0 flex-col items-center gap-1"
            >
              <div className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-dashed border-violet-500/60 bg-violet-500/10 text-violet-300 hover:bg-violet-500/20">
                <Plus className="h-4 w-4" />
              </div>
              <span className="text-[10px] text-slate-400">Add</span>
            </button>
            {storyBubbles.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => onOpenStory(st.id)}
                className="flex shrink-0 flex-col items-center gap-1"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-tr from-fuchsia-500 via-violet-500 to-cyan-400 p-[2px]">
                  <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-[#0c1018] text-xs font-bold text-white">
                    {st.dataUrl && st.kind === 'image' ? (
                      <img src={st.dataUrl} alt={st.authorName} className="h-full w-full object-cover" />
                    ) : (
                      st.authorName.slice(0, 2).toUpperCase()
                    )}
                  </div>
                </div>
                <span className="max-w-[46px] truncate text-[10px] text-slate-300">
                  {st.authorPeerId === identity?.peerId ? 'You' : st.authorName}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Chat Folders */}
        <div className="flex gap-1 border-b border-white/10 px-2.5 py-2">
          {FOLDERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setActiveFolder(f.id)}
              className={`flex-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                activeFolder === f.id
                  ? 'bg-violet-600/30 text-violet-200 ring-1 ring-violet-500/40'
                  : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Scrollable channel + VC + DM lists */}
        <div className="flex-1 overflow-y-auto px-2 py-2.5 space-y-4">
          {/* Saved Messages */}
          <button
            type="button"
            onClick={() => selectChat('saved')}
            className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium transition ${
              activeChatId === 'saved'
                ? 'bg-violet-600/25 text-white ring-1 ring-violet-500/40'
                : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-300">
              <Bookmark className="h-3.5 w-3.5" />
            </div>
            <span className="truncate">Saved Messages</span>
            <Lock className="ml-auto h-3 w-3 text-slate-500" />
          </button>

          {/* Text Channels */}
          {showGroups && (
            <div>
              <div className="mb-1 flex items-center justify-between px-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Text Channels
                </span>
                <button
                  type="button"
                  onClick={() => setAddingText((v) => !v)}
                  className="text-slate-400 hover:text-white"
                  title="Create text channel"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              {addingText && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newTextName.trim()) {
                      createTextChannel(newTextName);
                      setNewTextName('');
                      setAddingText(false);
                    }
                  }}
                  className="mb-1.5 flex gap-1 px-1"
                >
                  <input
                    value={newTextName}
                    onChange={(e) => setNewTextName(e.target.value)}
                    placeholder="channel-name"
                    autoFocus
                    className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs text-white focus:border-violet-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-violet-600 px-2 text-xs font-semibold text-white"
                  >
                    Add
                  </button>
                </form>
              )}
              <div className="space-y-0.5">
                {filteredChannels.map((ch) => {
                  const id = `channel:${ch.id}`;
                  const count = unread[id] ?? 0;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => selectChat(id)}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs transition ${
                        activeChatId === id
                          ? 'bg-white/10 font-semibold text-white'
                          : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                      }`}
                    >
                      <Hash className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                      <span className="truncate">{ch.name}</span>
                      {count > 0 && (
                        <span className="ml-auto rounded-full bg-violet-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Persistent Voice Channels */}
          {showGroups && (
            <div>
              <div className="mb-1 flex items-center justify-between px-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Voice Channels (Drop-In)
                </span>
                <button
                  type="button"
                  onClick={() => setAddingVc((v) => !v)}
                  className="text-slate-400 hover:text-white"
                  title="Create voice channel"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              {addingVc && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newVcName.trim()) {
                      createVoiceChannel(newVcName);
                      setNewVcName('');
                      setAddingVc(false);
                    }
                  }}
                  className="mb-1.5 flex gap-1 px-1"
                >
                  <input
                    value={newVcName}
                    onChange={(e) => setNewVcName(e.target.value)}
                    placeholder="vc-name"
                    autoFocus
                    className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs text-white focus:border-cyan-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-cyan-600 px-2 text-xs font-semibold text-white"
                  >
                    Add
                  </button>
                </form>
              )}
              <div className="space-y-1">
                {voiceChannels.map((vc) => {
                  const isInside =
                    activeCall?.mode === 'vc' && activeCall.channelId === vc.id;
                  return (
                    <div
                      key={vc.id}
                      className={`rounded-lg ${isInside ? 'bg-emerald-500/10 ring-1 ring-emerald-500/30' : ''}`}
                    >
                      <div className="flex items-center gap-1 pr-1">
                        <button
                          type="button"
                          onClick={() =>
                            isInside ? leaveVoiceChannel() : void joinVoiceChannel(vc.id, false)
                          }
                          className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs transition ${
                            isInside
                              ? 'font-semibold text-emerald-300'
                              : 'text-slate-300 hover:bg-white/5 hover:text-white'
                          }`}
                        >
                          <Volume2
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isInside ? 'text-emerald-400' : 'text-slate-500'
                            }`}
                          />
                          <span className="truncate">{vc.name}</span>
                          {vc.members.length > 0 && (
                            <span className="ml-auto text-[10px] text-slate-400">
                              {vc.members.length}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void ringPeer('room', true, vc.id)}
                          title="Ring everyone into this VC"
                          className="rounded p-1 text-slate-500 hover:bg-white/10 hover:text-emerald-300"
                        >
                          <Phone className="h-3 w-3" />
                        </button>
                      </div>
                      {vc.members.length > 0 && (
                        <div className="space-y-0.5 pb-1.5 pl-7 pr-2">
                          {vc.members.map((m) => {
                            const isSelf = m.peerId === identity?.peerId;
                            const speaking = isSelf
                              ? localSpeaking
                              : telemetry[m.peerId]?.speaking ?? false;
                            return (
                              <div
                                key={m.peerId}
                                className="flex items-center gap-2 py-0.5 text-[11px] text-slate-300"
                              >
                                <div
                                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[8px] font-bold ${
                                    speaking
                                      ? 'speaking-glow bg-emerald-600 text-white'
                                      : 'border-white/15 bg-slate-700 text-slate-200'
                                  }`}
                                >
                                  {m.displayName.slice(0, 1).toUpperCase()}
                                </div>
                                <span className="truncate">{m.displayName}</span>
                                <div className="ml-auto flex items-center gap-1 text-slate-400">
                                  {m.muted && <MicOff className="h-2.5 w-2.5 text-rose-400" />}
                                  {m.videoOn && <Video className="h-2.5 w-2.5 text-cyan-400" />}
                                  {m.screenSharing && (
                                    <MonitorUp className="h-2.5 w-2.5 text-violet-400" />
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Direct Messages */}
          {showDms && (
            <div>
              <div className="mb-1 flex items-center justify-between px-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Direct Messages
                </span>
                <span className="text-[10px] text-slate-500">
                  {peerList.filter((p) => p.online).length} online
                </span>
              </div>
              {filteredPeers.length === 0 ? (
                <div className="px-2 py-2 text-[11px] text-slate-500">
                  No peers yet. Share an invite link or open a 2nd tab with{' '}
                  <code className="text-slate-300">?profile=bob</code>.
                </div>
              ) : (
                <div className="space-y-0.5">
                  {filteredPeers.map((p) => {
                    const chatId = `dm:${p.identity.peerId}`;
                    const count = unread[chatId] ?? 0;
                    const expiring = isStreakExpiringSoon(p);
                    return (
                      <div
                        key={p.identity.peerId}
                        className={`group flex items-center gap-1 rounded-lg pr-1 transition ${
                          activeChatId === chatId ? 'bg-white/10' : 'hover:bg-white/5'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => selectChat(chatId)}
                          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left"
                        >
                          <div className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-slate-700 to-slate-800 text-[11px] font-bold text-white">
                            {p.identity.displayName.slice(0, 2).toUpperCase()}
                            <span
                              className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#0c1018] ${
                                p.online ? 'bg-emerald-400' : 'bg-slate-600'
                              }`}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1">
                              <span className="truncate text-xs font-medium text-slate-200">
                                {p.identity.displayName}
                              </span>
                              {p.verified && (
                                <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-400" />
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                              {p.streakCount > 0 && (
                                <span className="text-amber-300">
                                  🔥 {p.streakCount}
                                  {expiring ? ' ⏳' : ''}
                                </span>
                              )}
                              {telemetry[p.identity.peerId]?.rttMs != null && (
                                <span>{telemetry[p.identity.peerId]?.rttMs}ms</span>
                              )}
                            </div>
                          </div>
                          {count > 0 && (
                            <span className="rounded-full bg-violet-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                              {count}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onVerifyPeer(p.identity.peerId)}
                          title="Verify safety number / QR"
                          className="hidden rounded p-1 text-slate-500 hover:bg-white/10 hover:text-emerald-300 group-hover:block"
                        >
                          <ShieldCheck className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void ringPeer(p.identity.peerId, true)}
                          title="Direct video call"
                          className="hidden rounded p-1 text-slate-500 hover:bg-white/10 hover:text-cyan-300 group-hover:block"
                        >
                          <Video className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Active Voice Control Bar (Discord-style) */}
        {activeCall && (
          <div className="border-t border-emerald-500/25 bg-[#0a1614] px-3 py-2.5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-emerald-300">
                  {activeCall.mode === 'vc'
                    ? `VC: #${activeCall.channelName}`
                    : 'Direct E2EE Call'}
                </div>
                <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                  <span
                    className={`rounded px-1 py-0.5 font-mono ${
                      activeTelemetry?.route === 'relay'
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {activeTelemetry?.route === 'relay' ? 'TURN Relay' : 'Direct P2P'}
                  </span>
                  {activeTelemetry?.rttMs != null && (
                    <span className="font-mono text-slate-300">{activeTelemetry.rttMs} ms</span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={leaveVoiceChannel}
                title="Leave VC / Hang up"
                className="rounded-lg bg-rose-600 p-1.5 text-white hover:bg-rose-500"
              >
                <PhoneOff className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1">
              <button
                type="button"
                onClick={toggleMute}
                title={activeCall.muted ? 'Unmute' : 'Mute'}
                className={`flex items-center justify-center rounded-lg py-1.5 transition ${
                  activeCall.muted
                    ? 'bg-rose-500/25 text-rose-300'
                    : 'bg-white/10 text-slate-200 hover:bg-white/15'
                }`}
              >
                {activeCall.muted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={toggleDeafen}
                title={activeCall.deafened ? 'Undeafen' : 'Deafen'}
                className={`flex items-center justify-center rounded-lg py-1.5 transition ${
                  activeCall.deafened
                    ? 'bg-rose-500/25 text-rose-300'
                    : 'bg-white/10 text-slate-200 hover:bg-white/15'
                }`}
              >
                {activeCall.deafened ? (
                  <HeadphoneOff className="h-3.5 w-3.5" />
                ) : (
                  <Headphones className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => void toggleCamera()}
                title="Toggle camera"
                className={`flex items-center justify-center rounded-lg py-1.5 transition ${
                  activeCall.video
                    ? 'bg-cyan-500/25 text-cyan-300'
                    : 'bg-white/10 text-slate-200 hover:bg-white/15'
                }`}
              >
                {activeCall.video ? <Video className="h-3.5 w-3.5" /> : <VideoOff className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => void toggleScreenShare()}
                title="Share screen"
                className={`flex items-center justify-center rounded-lg py-1.5 transition ${
                  activeCall.screenSharing
                    ? 'bg-violet-500/30 text-violet-200'
                    : 'bg-white/10 text-slate-200 hover:bg-white/15'
                }`}
              >
                <MonitorUp className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* User Footer Bar */}
        <div className="pb-safe flex items-center justify-between border-t border-white/10 bg-[#080b12] px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <div
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/10 bg-gradient-to-br from-violet-600 to-indigo-600 text-xs font-bold text-white ${
                localSpeaking ? 'speaking-glow' : ''
              }`}
            >
              {identity?.displayName.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-white">
                {identity?.displayName}
              </div>
              <div className="truncate font-mono text-[10px] text-slate-500">
                {identity?.peerId.slice(0, 10)}…
              </div>
            </div>
          </div>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={onOpenGallery}
              title="Local Saved Gallery"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-cyan-300"
            >
              <Images className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onOpenNetwork}
              title="Network & TURN Settings"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-violet-300"
            >
              <Settings className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={lockVault}
              title="Lock Vault"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-rose-300"
            >
              <Lock className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
};
