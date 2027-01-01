import React, { useEffect, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import {
  computeSafetyNumber,
  toPublicIdentity,
  type SafetyNumber,
} from '@veilcomm/crypto';
import { useApp } from '../store/appStore';
import { LocalQrCode } from '../utils/qrcode';

export const SafetyVerifyModal: React.FC<{
  peerId: string | null;
  onClose: () => void;
}> = ({ peerId, onClose }) => {
  const { identity, peers, setPeerVerified } = useApp();
  const [safety, setSafety] = useState<SafetyNumber | null>(null);
  const peer = peerId ? peers[peerId] ?? null : null;

  useEffect(() => {
    if (!identity || !peer) {
      setSafety(null);
      return;
    }
    let active = true;
    computeSafetyNumber(toPublicIdentity(identity), peer.identity).then((sn) => {
      if (active) setSafety(sn);
    });
    return () => {
      active = false;
    };
  }, [identity, peer]);

  if (!peerId || !peer) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0d111b] p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-400" />
            <div>
              <h3 className="text-sm font-bold text-white">Verify Safety Number</h3>
              <p className="text-[11px] text-slate-400">
                Compare out-of-band with {peer.identity.displayName} against MITM attacks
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

        {safety ? (
          <div className="flex flex-col items-center space-y-4">
            <LocalQrCode value={safety.qrPayload} size={184} />
            <div className="text-2xl tracking-widest">{safety.emojiDigest}</div>
            <pre className="w-full rounded-xl border border-white/10 bg-black/40 p-3 text-center font-mono text-sm leading-relaxed tracking-wider text-emerald-200">
              {safety.formatted}
            </pre>
            <div className="text-[11px] text-slate-400">
              Short fingerprint: <code className="text-white">{safety.shortHex}</code>
            </div>
            <button
              type="button"
              onClick={() => {
                setPeerVerified(peer.identity.peerId, !peer.verified);
                onClose();
              }}
              className={`w-full rounded-xl py-2.5 text-sm font-semibold transition ${
                peer.verified
                  ? 'border border-white/15 bg-white/10 text-slate-200 hover:bg-white/15'
                  : 'bg-emerald-600 text-white hover:bg-emerald-500'
              }`}
            >
              {peer.verified ? 'Clear Verified Status' : 'Mark Peer as Verified'}
            </button>
          </div>
        ) : (
          <div className="py-8 text-center text-xs text-slate-400">
            Computing iterated BLAKE2b safety number…
          </div>
        )}
      </div>
    </div>
  );
};
