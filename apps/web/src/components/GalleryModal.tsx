import React, { useEffect, useState } from 'react';
import { Download, Images, Send, Trash2, X } from 'lucide-react';
import { useApp } from '../store/appStore';
import type { SavedGalleryItem } from '../types';

const GalleryTile: React.FC<{
  item: SavedGalleryItem;
  onExport: () => void;
  onSend: () => void;
  onDelete: () => void;
}> = ({ item, onExport, onSend, onDelete }) => {
  const { loadMediaBlob } = useApp();
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objUrl: string | null = null;
    loadMediaBlob(item.mediaId).then((blob) => {
      if (!active || !blob) return;
      objUrl = URL.createObjectURL(blob);
      setUrl(objUrl);
    });
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [item.mediaId, loadMediaBlob]);

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-white/10 bg-[#0d121d]">
      <div className="relative aspect-square bg-black">
        {url ? (
          item.kind === 'video' ? (
            <video src={url} controls playsInline className="h-full w-full object-cover" />
          ) : (
            <img src={url} alt={item.fileName} className="h-full w-full object-cover" />
          )
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-slate-500">
            Decrypting…
          </div>
        )}
        <span className="absolute left-1.5 top-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-cyan-200">
          {item.kind}
        </span>
      </div>
      <div className="p-2 text-[11px]">
        <div className="truncate font-medium text-white">{item.caption || item.fileName}</div>
        <div className="text-[10px] text-slate-500">
          {(item.sizeBytes / 1024 / 1024).toFixed(2)} MB ·{' '}
          {new Date(item.createdAt).toLocaleDateString()}
        </div>
        <div className="mt-2 flex items-center gap-1">
          <button
            type="button"
            onClick={onSend}
            className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-violet-600 py-1 text-[10px] font-semibold text-white hover:bg-violet-500"
          >
            <Send className="h-3 w-3" /> Send
          </button>
          <button
            type="button"
            onClick={onExport}
            title="Save to device"
            className="rounded-lg bg-white/10 p-1 text-cyan-300 hover:bg-white/20"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            title="Delete"
            className="rounded-lg bg-white/10 p-1 text-rose-400 hover:bg-rose-500/20"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};

export const GalleryModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const {
    gallery,
    activeChatId,
    exportMediaToDevice,
    deleteGalleryItem,
    loadMediaBlob,
    sendMediaFile,
  } = useApp();

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0b0f18] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Images className="h-5 w-5 text-cyan-400" />
            <div>
              <h3 className="text-sm font-bold text-white">Local Encrypted Media Gallery</h3>
              <p className="text-[11px] text-slate-400">
                {gallery.length} saved item{gallery.length === 1 ? '' : 's'} · Stored on-device in OPFS/IndexedDB (0 cloud storage)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {gallery.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-400">
              No saved photos or videos yet. Use the Camera button to capture unlimited-length media!
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {gallery.map((item) => (
                <GalleryTile
                  key={item.id}
                  item={item}
                  onExport={() => void exportMediaToDevice(item.mediaId, item.fileName)}
                  onDelete={() => void deleteGalleryItem(item.id)}
                  onSend={async () => {
                    const blob = await loadMediaBlob(item.mediaId);
                    if (!blob) return;
                    await sendMediaFile({
                      chatId: activeChatId,
                      blob,
                      fileName: item.fileName,
                      kind: item.kind === 'photo' ? 'image' : 'video',
                      caption: item.caption,
                      durationSec: item.durationSec,
                    });
                    onClose();
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
