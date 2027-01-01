import React, { useState } from 'react';
import { Shield, Lock, KeyRound, UserPlus, Sparkles, Trash2 } from 'lucide-react';
import { useApp } from '../store/appStore';

export const VaultGate: React.FC = () => {
  const {
    profile,
    vaultExists,
    busy,
    authError,
    pendingInviteUrl,
    setupNewVault,
    unlockVault,
    resetVault,
  } = useApp();

  const [displayName, setDisplayName] = useState(
    profile !== 'default' ? profile.charAt(0).toUpperCase() + profile.slice(1) : '',
  );
  const [passphrase, setPassphrase] = useState('');
  const [inviteInput, setInviteInput] = useState(pendingInviteUrl ?? '');
  const [accessPasscode, setAccessPasscode] = useState('');
  const [showInviteField, setShowInviteField] = useState(Boolean(pendingInviteUrl));
  const [showPasscodeField, setShowPasscodeField] = useState(false);
  const [confirmWipe, setConfirmWipe] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passphrase.trim()) return;
    if (vaultExists) {
      await unlockVault(passphrase);
    } else {
      await setupNewVault(
        displayName.trim() || 'Member',
        passphrase,
        inviteInput,
        accessPasscode,
      );
    }
  };

  return (
    <div className="flex min-h-full w-full items-center justify-center bg-[#07090f] px-4 py-8 text-slate-100">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(124,58,237,0.16),transparent_42%),radial-gradient(circle_at_80%_75%,rgba(6,182,212,0.12),transparent_45%)]" />

      <div className="relative w-full max-w-md rounded-2xl border border-white/10 bg-[#0d111a]/95 p-6 shadow-2xl backdrop-blur-xl sm:p-8">
        <div className="mb-6 flex items-center gap-3.5">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 via-indigo-600 to-cyan-500 shadow-lg shadow-violet-900/40">
            <Shield className="h-6 w-6 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">VeilComm</h1>
            <p className="text-xs text-slate-400">
              $0 · E2EE · P2P Voice, Calls, Chat &amp; Unlimited Media
            </p>
          </div>
        </div>

        <div className="mb-5 flex flex-wrap gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-emerald-300">
            <Lock className="h-3 w-3" /> X25519 + XChaCha20-Poly1305
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 text-violet-300">
            <KeyRound className="h-3 w-3" /> Argon2id Vault
          </span>
          {profile !== 'default' && (
            <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-cyan-300">
              Profile: {profile}
            </span>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {!vaultExists && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Display Name (no phone number or email)
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Alice"
                required
                maxLength={32}
                className="w-full rounded-xl border border-white/10 bg-[#070a11] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
              />
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              {vaultExists ? 'Unlock Local Vault Passphrase' : 'Create Local Vault Passphrase'}
            </label>
            <input
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder={vaultExists ? 'Enter passphrase…' : 'Strong passphrase (local only)'}
              required
              minLength={vaultExists ? 1 : 4}
              autoFocus
              className="w-full rounded-xl border border-white/10 bg-[#070a11] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
            />
            <p className="mt-1.5 text-[11px] text-slate-500">
              Never leaves this device. Encrypts your Ed25519/X25519 keys, chats &amp; local media.
            </p>
          </div>

          {!vaultExists && (
            <div className="space-y-3">
              {!showInviteField ? (
                <button
                  type="button"
                  onClick={() => setShowInviteField(true)}
                  className="inline-flex items-center gap-1.5 text-xs text-cyan-300 hover:text-cyan-200"
                >
                  <UserPlus className="h-3.5 w-3.5" /> Have an invite link or code?
                </button>
              ) : (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Signed Invite Link / Code (optional)
                  </label>
                  <input
                    type="text"
                    value={inviteInput}
                    onChange={(e) => setInviteInput(e.target.value)}
                    placeholder="veil1_... or https://...#invite=..."
                    className="w-full rounded-xl border border-white/10 bg-[#070a11] px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
                  />
                </div>
              )}

              {!showPasscodeField ? (
                <button
                  type="button"
                  onClick={() => setShowPasscodeField(true)}
                  className="block text-xs text-slate-400 hover:text-violet-300"
                >
                  + Optional group server passcode
                </button>
              ) : (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Group Server Access Passcode (optional)
                  </label>
                  <input
                    type="password"
                    value={accessPasscode}
                    onChange={(e) => setAccessPasscode(e.target.value)}
                    placeholder="Only if your server sets ACCESS_PASSCODE"
                    className="w-full rounded-xl border border-white/10 bg-[#070a11] px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none"
                  />
                </div>
              )}
            </div>
          )}

          {authError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {authError}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-violet-900/40 transition hover:from-violet-500 hover:to-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Sparkles className="h-4 w-4" />
            {busy
              ? vaultExists
                ? 'Deriving Argon2id key…'
                : 'Generating identity keys…'
              : vaultExists
                ? 'Unlock Vault'
                : 'Create Encrypted Identity'}
          </button>
        </form>

        {vaultExists && (
          <div className="mt-5 flex items-center justify-between border-t border-white/10 pt-4 text-[11px] text-slate-500">
            <span>2-tab test: add ?profile=bob</span>
            {!confirmWipe ? (
              <button
                type="button"
                onClick={() => setConfirmWipe(true)}
                className="inline-flex items-center gap-1 text-rose-400 hover:text-rose-300"
              >
                <Trash2 className="h-3 w-3" /> Reset vault
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setConfirmWipe(false);
                  resetVault();
                }}
                className="rounded bg-rose-500/20 px-2 py-0.5 font-semibold text-rose-300 hover:bg-rose-500/30"
              >
                Confirm wipe
              </button>
            )}
          </div>
        )}
        {!vaultExists && (
          <p className="mt-5 border-t border-white/10 pt-3 text-center text-[11px] text-slate-500">
            Local 2-tab test: open a second tab with <code className="text-slate-300">?profile=bob</code>
          </p>
        )}
      </div>
    </div>
  );
};
