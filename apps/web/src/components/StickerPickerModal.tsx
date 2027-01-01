import React, { useRef } from 'react';
import { Plus, Smile, Trash2, X } from 'lucide-react';
import { useApp } from '../store/appStore';

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

export const StickerPickerModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const {
    stickers,
    activeChatId,
    addCustomSticker,
    deleteCustomSticker,
    sendMediaFile,
  } = useApp();
  const inputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0d111b] p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Smile className="h-5 w-5 text-amber-400" />
            <div>
              <h3 className="text-sm font-bold text-white">Custom Stickers (PNG / WebP)</h3>
              <p className="text-[11px] text-slate-400">Stored locally, sent E2EE P2P</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/webp,image/gif"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              void addCustomSticker(file);
              e.target.value = '';
            }
          }}
        />

        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="mb-4 flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-violet-500/40 bg-violet-500/10 py-2.5 text-xs font-semibold text-violet-200 hover:bg-violet-500/20"
        >
          <Plus className="h-4 w-4" /> Import PNG / WebP Sticker
        </button>

        {stickers.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            No custom stickers yet. Import any transparent PNG or WebP image!
          </div>
        ) : (
          <div className="grid max-h-64 grid-cols-4 gap-2 overflow-y-auto">
            {stickers.map((stk) => (
              <div
                key={stk.id}
                className="group relative flex flex-col items-center rounded-xl border border-white/10 bg-black/30 p-2 hover:border-violet-400/50"
              >
                <button
                  type="button"
                  onClick={async () => {
                    const blob = await dataUrlToBlob(stk.dataUrl);
                    await sendMediaFile({
                      chatId: activeChatId,
                      blob,
                      fileName: `${stk.name}.webp`,
                      kind: 'sticker',
                    });
                    onClose();
                  }}
                  className="flex h-14 w-14 items-center justify-center"
                >
                  <img
                    src={stk.dataUrl}
                    alt={stk.name}
                    className="max-h-14 max-w-14 object-contain"
                  />
                </button>
                <button
                  type="button"
                  onClick={() => deleteCustomSticker(stk.id)}
                  className="absolute right-1 top-1 hidden rounded bg-black/70 p-0.5 text-rose-400 group-hover:block"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
