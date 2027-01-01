import React, { useState } from 'react';
import { X } from 'lucide-react';
import { AppProvider, useApp } from './store/appStore';
import { VaultGate } from './components/VaultGate';
import { Sidebar } from './components/Sidebar';
import { ChatPane } from './components/ChatPane';
import { CallStage } from './components/CallStage';
import { IncomingCallOverlay } from './components/IncomingCallOverlay';
import { CameraEditorModal } from './components/CameraEditorModal';
import { GalleryModal } from './components/GalleryModal';
import { StoryViewerModal } from './components/StoryViewerModal';
import { InviteModal } from './components/InviteModal';
import { SafetyVerifyModal } from './components/SafetyVerifyModal';
import { NetworkSettingsModal } from './components/NetworkSettingsModal';
import { StickerPickerModal } from './components/StickerPickerModal';
import { PollModal } from './components/PollModal';

const WorkspaceShell: React.FC = () => {
  const { unlocked, activeCall, toasts, dismissToast } = useApp();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'chat' | 'call'>('chat');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [networkOpen, setNetworkOpen] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const [stickersOpen, setStickersOpen] = useState(false);
  const [storyTarget, setStoryTarget] = useState<string | 'new' | null>(null);
  const [verifyPeerId, setVerifyPeerId] = useState<string | null>(null);

  if (!unlocked) {
    return (
      <>
        <VaultGate />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const showCallStage = Boolean(activeCall && viewMode === 'call');

  return (
    <div className="flex h-full w-full overflow-hidden bg-[#090b10] text-slate-100">
      <Sidebar
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onOpenInvite={() => setInviteOpen(true)}
        onOpenNetwork={() => setNetworkOpen(true)}
        onOpenGallery={() => setGalleryOpen(true)}
        onOpenStory={(target) => setStoryTarget(target)}
        onVerifyPeer={(peerId) => setVerifyPeerId(peerId)}
      />

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {showCallStage ? (
          <CallStage onBackToChat={() => setViewMode('chat')} />
        ) : (
          <ChatPane
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onOpenCamera={() => setCameraOpen(true)}
            onOpenPoll={() => setPollOpen(true)}
            onOpenStickers={() => setStickersOpen(true)}
            onVerifyPeer={(peerId) => setVerifyPeerId(peerId)}
            onSwitchToCall={() => setViewMode('call')}
          />
        )}
      </main>

      <IncomingCallOverlay />
      <CameraEditorModal open={cameraOpen} onClose={() => setCameraOpen(false)} />
      <GalleryModal open={galleryOpen} onClose={() => setGalleryOpen(false)} />
      <StoryViewerModal
        storyTarget={storyTarget}
        onClose={() => setStoryTarget(null)}
      />
      <InviteModal open={inviteOpen} onClose={() => setInviteOpen(false)} />
      <SafetyVerifyModal
        peerId={verifyPeerId}
        onClose={() => setVerifyPeerId(null)}
      />
      <NetworkSettingsModal
        open={networkOpen}
        onClose={() => setNetworkOpen(false)}
      />
      <StickerPickerModal
        open={stickersOpen}
        onClose={() => setStickersOpen(false)}
      />
      <PollModal open={pollOpen} onClose={() => setPollOpen(false)} />
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};

const ToastStack: React.FC<{
  toasts: Array<{ id: string; text: string; kind: 'info' | 'success' | 'error' }>;
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex max-w-xs flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs shadow-xl backdrop-blur ${
            t.kind === 'error'
              ? 'border-rose-500/40 bg-rose-950/90 text-rose-200'
              : t.kind === 'success'
                ? 'border-emerald-500/40 bg-emerald-950/90 text-emerald-200'
                : 'border-white/15 bg-[#0e1320]/95 text-slate-100'
          }`}
        >
          <span>{t.text}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};

export default function App() {
  return (
    <AppProvider>
      <WorkspaceShell />
    </AppProvider>
  );
}
