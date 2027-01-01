import React from 'react';
import { Phone, PhoneOff, Video } from 'lucide-react';
import { useApp } from '../store/appStore';

export const IncomingCallOverlay: React.FC = () => {
  const { incomingCall, acceptIncomingCall, declineIncomingCall } = useApp();
  if (!incomingCall) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md">
      <div className="w-full max-w-sm rounded-3xl border border-emerald-500/30 bg-[#0d141c] p-6 text-center shadow-2xl">
        <div className="mx-auto mb-4 flex h-24 w-24 items-center justify-center rounded-full border-2 border-emerald-400 bg-gradient-to-br from-emerald-600/40 to-cyan-600/40 text-3xl font-bold text-white speaking-glow">
          {incomingCall.fromPeer.displayName.slice(0, 2).toUpperCase()}
        </div>
        <div className="text-xs font-semibold uppercase tracking-widest text-emerald-300">
          {incomingCall.target === 'room'
            ? 'Room Voice Channel Ring'
            : `Incoming ${incomingCall.video ? 'Video' : 'Voice'} Call`}
        </div>
        <h3 className="mt-1 text-2xl font-bold text-white">
          {incomingCall.fromPeer.displayName}
        </h3>
        <p className="mt-1 text-xs text-slate-400">
          End-to-end encrypted · Direct P2P (DTLS-SRTP)
        </p>

        <div className="mt-7 flex items-center justify-center gap-6">
          <button
            type="button"
            onClick={declineIncomingCall}
            className="flex h-16 w-16 flex-col items-center justify-center rounded-full bg-rose-600 text-white shadow-lg shadow-rose-900/50 transition hover:bg-rose-500"
            title="Decline"
          >
            <PhoneOff className="h-6 w-6" />
          </button>
          <button
            type="button"
            onClick={() => void acceptIncomingCall()}
            className="flex h-16 w-16 flex-col items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg shadow-emerald-900/50 transition hover:bg-emerald-400"
            title="Accept"
          >
            {incomingCall.video ? (
              <Video className="h-6 w-6" />
            ) : (
              <Phone className="h-6 w-6" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
