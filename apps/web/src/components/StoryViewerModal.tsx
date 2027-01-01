import React, { useEffect, useState } from 'react';
import { Eye, Send, Sparkles, X } from 'lucide-react';
import { useApp } from '../store/appStore';

interface StoryViewerModalProps {
  storyTarget: string | 'new' | null;
  onClose: () => void;
}

const STORY_BGS = [
  'linear-gradient(135deg, #4f46e5, #0891b2)',
  'linear-gradient(135deg, #7c3aed, #ec4899)',
  'linear-gradient(135deg, #0f766e, #2563eb)',
  'linear-gradient(135deg, #b45309, #be123c)',
  'linear-gradient(135deg, #111827, #374151)',
];

export const StoryViewerModal: React.FC<StoryViewerModalProps> = ({
  storyTarget,
  onClose,
}) => {
  const {
    identity,
    stories,
    postStory,
    markStoryViewed,
    sendTextMessage,
    loadMediaBlob,
    pushToast,
  } = useApp();

  const [newText, setNewText] = useState('');
  const [newBg, setNewBg] = useState(STORY_BGS[0]!);
  const [replyText, setReplyText] = useState('');
  const [index, setIndex] = useState(0);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);

  const activeStory = storyTarget && storyTarget !== 'new' ? stories[index] ?? null : null;

  useEffect(() => {
    if (!storyTarget || storyTarget === 'new') return;
    const foundIdx = stories.findIndex((s) => s.id === storyTarget);
    setIndex(foundIdx >= 0 ? foundIdx : 0);
  }, [storyTarget, stories]);

  useEffect(() => {
    if (!activeStory) return;
    void markStoryViewed(activeStory.id);
    let active = true;
    let objUrl: string | null = null;
    if (activeStory.dataUrl) {
      setMediaUrl(activeStory.dataUrl);
    } else if (activeStory.mediaId) {
      loadMediaBlob(activeStory.mediaId).then((blob) => {
        if (!active || !blob) return;
        objUrl = URL.createObjectURL(blob);
        setMediaUrl(objUrl);
      });
    } else {
      setMediaUrl(null);
    }
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [activeStory, loadMediaBlob, markStoryViewed]);

  if (!storyTarget) return null;

  if (storyTarget === 'new') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0d111b] p-5 shadow-2xl">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-fuchsia-400" />
              <h3 className="text-sm font-bold text-white">Post 24h Encrypted Story</h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-slate-400 hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div
            className="mb-4 flex h-56 items-center justify-center rounded-2xl p-6 text-center shadow-inner"
            style={{ background: newBg }}
          >
            <textarea
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              placeholder="Write something for your private group… (auto-deletes in 24h)"
              className="w-full resize-none bg-transparent text-center text-lg font-bold text-white placeholder-white/60 focus:outline-none"
              rows={4}
            />
          </div>
          <div className="mb-4 flex items-center gap-2">
            {STORY_BGS.map((bg) => (
              <button
                key={bg}
                type="button"
                onClick={() => setNewBg(bg)}
                style={{ background: bg }}
                className={`h-7 w-7 rounded-full border-2 ${
                  newBg === bg ? 'border-white scale-110' : 'border-transparent'
                }`}
              />
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-white/10 px-4 py-2 text-xs text-slate-200"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!newText.trim()}
              onClick={async () => {
                await postStory({ kind: 'text', text: newText.trim(), bgColor: newBg });
                setNewText('');
                onClose();
              }}
              className="rounded-xl bg-gradient-to-r from-fuchsia-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
            >
              Share Story (P2P)
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!activeStory) return null;
  const hrsLeft = Math.max(
    1,
    Math.round((activeStory.expiresAt - Date.now()) / (1000 * 60 * 60)),
  );

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/95 p-4">
      <div className="w-full max-w-md space-y-3">
        {/* Progress Bars */}
        <div className="flex gap-1">
          {stories.map((s, i) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setIndex(i)}
              className={`h-1 flex-1 rounded-full transition ${
                i <= index ? 'bg-white' : 'bg-white/25'
              }`}
            />
          ))}
        </div>

        {/* Author header */}
        <div className="flex items-center justify-between text-white">
          <div>
            <div className="text-sm font-semibold">{activeStory.authorName}</div>
            <div className="text-[10px] text-slate-400">Expires in {hrsLeft}h · P2P E2EE</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-white/10 p-1.5 hover:bg-white/20"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Story Canvas */}
        <div
          className="relative flex aspect-[9/14] max-h-[68vh] w-full items-center justify-center overflow-hidden rounded-3xl shadow-2xl"
          style={{
            background: activeStory.bgColor ?? 'linear-gradient(135deg, #4f46e5, #0891b2)',
          }}
        >
          {activeStory.kind === 'image' && mediaUrl ? (
            <img src={mediaUrl} alt="Story" className="h-full w-full object-contain bg-black" />
          ) : activeStory.kind === 'video' && mediaUrl ? (
            <video src={mediaUrl} controls autoPlay playsInline className="h-full w-full bg-black object-contain" />
          ) : null}
          {activeStory.text && (
            <div
              className={`${
                activeStory.kind === 'text'
                  ? 'p-6 text-center text-2xl font-bold text-white'
                  : 'absolute inset-x-0 bottom-4 bg-black/55 px-4 py-2 text-center text-sm font-semibold text-white'
              }`}
            >
              {activeStory.text}
            </div>
          )}
        </div>

        {/* Viewers + Quick Reply */}
        <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
          <span className="inline-flex items-center gap-1">
            <Eye className="h-3.5 w-3.5 text-cyan-400" />
            {activeStory.viewers.length} viewer{activeStory.viewers.length === 1 ? '' : 's'}
          </span>
          {activeStory.authorPeerId === identity?.peerId && activeStory.viewers.length > 0 && (
            <span className="truncate text-[10px] text-slate-400">
              {activeStory.viewers.map((v) => v.name).join(', ')}
            </span>
          )}
        </div>

        {activeStory.authorPeerId !== identity?.peerId && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!replyText.trim()) return;
              await sendTextMessage({
                chatId: `dm:${activeStory.authorPeerId}`,
                text: `Replied to story: "${replyText.trim()}"`,
              });
              setReplyText('');
              pushToast('Quick reply sent!', 'success');
            }}
            className="flex gap-2"
          >
            <input
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder="Send encrypted quick reply…"
              className="flex-1 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs text-white placeholder-slate-400 focus:border-violet-400 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-xl bg-violet-600 px-3 text-white hover:bg-violet-500"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
