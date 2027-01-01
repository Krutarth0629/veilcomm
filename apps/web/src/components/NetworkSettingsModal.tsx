import React, { useEffect, useState } from 'react';
import { Globe, ShieldAlert, X, Zap } from 'lucide-react';
import { useApp } from '../store/appStore';
import type { NetworkSettings } from '../types';

export const NetworkSettingsModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const { network, updateNetworkSettings, telemetry, peers } = useApp();
  const [draft, setDraft] = useState<NetworkSettings>(network);
  const [stunText, setStunText] = useState(network.stunUrls.join('\n'));
  const [turnText, setTurnText] = useState(network.turnUrls.join('\n'));

  useEffect(() => {
    if (open) {
      setDraft(network);
      setStunText(network.stunUrls.join('\n'));
      setTurnText(network.turnUrls.join('\n'));
    }
  }, [open, network]);

  if (!open) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    updateNetworkSettings({
      ...draft,
      stunUrls: stunText.split('\n').map((s) => s.trim()).filter(Boolean),
      turnUrls: turnText.split('\n').map((s) => s.trim()).filter(Boolean),
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <form
        onSubmit={handleSave}
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0d111b] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Globe className="h-5 w-5 text-violet-400" />
            <div>
              <h3 className="text-sm font-bold text-white">Network, TURN &amp; IP Privacy</h3>
              <p className="text-[11px] text-slate-400">
                Global low-latency config (Cloudflare Calls TURN / Metered / coturn)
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

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* Speed vs IP Privacy Toggle */}
          <div className="rounded-xl border border-white/10 bg-black/30 p-3">
            <div className="mb-2 font-semibold text-white">
              Speed vs. IP Privacy Policy
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDraft({ ...draft, iceTransportPolicy: 'all' })}
                className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition ${
                  draft.iceTransportPolicy === 'all'
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                    : 'border-white/10 bg-white/5 text-slate-400'
                }`}
              >
                <span className="inline-flex items-center gap-1 font-semibold">
                  <Zap className="h-3.5 w-3.5" /> Direct P2P First
                </span>
                <span className="mt-0.5 text-[10px] opacity-80">
                  Lowest latency &amp; $0 unlimited media. Peers see IPs.
                </span>
              </button>
              <button
                type="button"
                onClick={() => setDraft({ ...draft, iceTransportPolicy: 'relay' })}
                className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition ${
                  draft.iceTransportPolicy === 'relay'
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                    : 'border-white/10 bg-white/5 text-slate-400'
                }`}
              >
                <span className="inline-flex items-center gap-1 font-semibold">
                  <ShieldAlert className="h-3.5 w-3.5" /> Hide IP (Relay-Only)
                </span>
                <span className="mt-0.5 text-[10px] opacity-80">
                  Forces TURN relay so peers never see your IP. Requires TURN.
                </span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-slate-300">Room ID</label>
              <input
                value={draft.roomId}
                onChange={(e) => setDraft({ ...draft, roomId: e.target.value })}
                className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-2 font-mono text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-300">Room Name</label>
              <input
                value={draft.roomName}
                onChange={(e) => setDraft({ ...draft, roomName: e.target.value })}
                className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-2 text-white"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-slate-300">Signaling WebSocket URL</label>
            <input
              value={draft.signalingUrl}
              onChange={(e) => setDraft({ ...draft, signalingUrl: e.target.value })}
              placeholder="wss://veilcomm-signaling.<your-subdomain>.workers.dev"
              className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-2 font-mono text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-slate-300">
              Group Access Passcode (optional — matches Worker secret <code className="text-violet-300">ACCESS_PASSCODE</code>)
            </label>
            <input
              type="password"
              value={draft.accessPasscode}
              onChange={(e) => setDraft({ ...draft, accessPasscode: e.target.value })}
              placeholder="Leave blank for open local dev server"
              className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-2 font-mono text-white"
            />
            <p className="mt-1 text-[10px] text-slate-500">
              Stored encrypted inside your local Argon2id vault. Ephemeral TURN credentials (1h TTL) are minted server-side at <code className="text-cyan-300">/api/turn-credentials</code> when manual TURN fields below are blank.
            </p>
          </div>

          <div>
            <label className="mb-1 block text-slate-300">STUN Servers (one per line)</label>
            <textarea
              rows={2}
              value={stunText}
              onChange={(e) => setStunText(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 font-mono text-[11px] text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-slate-300">
              TURN URLs (Cloudflare Calls / Metered / coturn — supports turns:...:443?transport=tcp)
            </label>
            <textarea
              rows={2}
              value={turnText}
              onChange={(e) => setTurnText(e.target.value)}
              placeholder="turn:turn.cloudflare.com:3478&#10;turns:turn.cloudflare.com:443?transport=tcp"
              className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 font-mono text-[11px] text-white"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-slate-300">TURN Username</label>
              <input
                value={draft.turnUsername}
                onChange={(e) => setDraft({ ...draft, turnUsername: e.target.value })}
                className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 font-mono text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-300">TURN Credential</label>
              <input
                type="password"
                value={draft.turnCredential}
                onChange={(e) => setDraft({ ...draft, turnCredential: e.target.value })}
                className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 font-mono text-white"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-slate-300">
            <input
              type="checkbox"
              checked={draft.forceTurnTls443}
              onChange={(e) => setDraft({ ...draft, forceTurnTls443: e.target.checked })}
              className="rounded"
            />
            Auto-append <code className="text-cyan-300">turns:...:443?transport=tcp</code> for mobile CGNAT &amp; campus Wi-Fi
          </label>

          <div>
            <label className="mb-1 block text-slate-300">
              Dynamic TURN Credential API (optional Cloudflare Worker proxy)
            </label>
            <input
              value={draft.turnApiUrl}
              onChange={(e) => setDraft({ ...draft, turnApiUrl: e.target.value })}
              placeholder="https://turn-token.<your-subdomain>.workers.dev"
              className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 font-mono text-white"
            />
          </div>

          <div className="rounded-xl border border-white/10 bg-black/25 p-3">
            <div className="mb-1 font-semibold text-slate-300">
              Media Transport (Pluggable SFU Ready)
            </div>
            <p className="text-[11px] text-slate-500">
              Active: <code className="text-emerald-300">P2PMeshTransport</code> (unlimited $0 for 1-on-1 &amp; 2–4 person VCs). Future 5+ person rooms can plug into LiveKit SFU + SFrame E2EE behind the <code className="text-slate-300">MediaTransport</code> interface.
            </p>
          </div>

          {Object.keys(telemetry).length > 0 && (
            <div className="rounded-xl border border-white/10 bg-black/25 p-3">
              <div className="mb-1.5 font-semibold text-slate-300">Live Peer Telemetry</div>
              <div className="space-y-1 font-mono text-[10px]">
                {Object.values(telemetry).map((t) => (
                  <div key={t.peerId} className="flex justify-between text-slate-400">
                    <span>{peers[t.peerId]?.identity.displayName ?? t.peerId.slice(0, 8)}</span>
                    <span>
                      {t.route.toUpperCase()} · {t.rttMs ?? '—'}ms · DC:{t.dataChannelOpen ? 'OPEN' : 'WAIT'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-white/10 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-white/10 px-4 py-2 text-xs text-slate-200"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500"
          >
            Save &amp; Reconnect
          </button>
        </div>
      </form>
    </div>
  );
};
