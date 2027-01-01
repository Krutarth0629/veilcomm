import React, { useEffect, useState } from 'react';
import { Check, Copy, UserPlus, X } from 'lucide-react';
import { useApp } from '../store/appStore';
import { LocalQrCode } from '../utils/qrcode';

export const InviteModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const { generateInviteLink, redeemInvite, network } = useApp();
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [inputCode, setInputCode] = useState('');
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setResult(null);
    generateInviteLink()
      .then((l) => setLink(l))
      .catch(() => {});
  }, [open, generateInviteLink]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0d111b] p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UserPlus className="h-5 w-5 text-cyan-400" />
            <div>
              <h3 className="text-sm font-bold text-white">Signed Invite Links</h3>
              <p className="text-[11px] text-slate-400">
                Ed25519-signed · 24h expiry · No phone number or SMS
              </p>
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

        <div className="mb-4 flex flex-col items-center rounded-2xl border border-white/10 bg-black/30 p-4">
          {link && <LocalQrCode value={link} size={172} />}
          <div className="mt-2 text-[11px] text-slate-400">
            Room: <span className="font-mono text-cyan-300">{network.roomId}</span>
          </div>
          <div className="mt-3 flex w-full gap-1.5">
            <input
              readOnly
              value={link}
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 font-mono text-[10px] text-slate-300"
            />
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(link);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1800);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>

        <div className="border-t border-white/10 pt-4">
          <label className="mb-1.5 block text-xs font-semibold text-slate-300">
            Redeem someone else&apos;s invite link / code
          </label>
          <div className="flex gap-2">
            <input
              value={inputCode}
              onChange={(e) => setInputCode(e.target.value)}
              placeholder="veil1_... or https://...#invite=..."
              className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={async () => {
                const res = await redeemInvite(inputCode);
                setResult(res);
                if (res.ok) setInputCode('');
              }}
              className="rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-violet-500"
            >
              Join
            </button>
          </div>
          {result && (
            <p className={`mt-2 text-xs ${result.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
              {result.message}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
