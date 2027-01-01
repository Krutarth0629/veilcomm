import {
  base64UrlToBytes,
  bytesToHex,
  concatBytes,
  utf8ToBytes,
} from './encoding.js';
import type { PublicIdentity } from './identity.js';
import { blake2b } from './sodium.js';

export interface SafetyNumber {
  /** 60-digit deterministic Signal-style safety number (12 groups of 5 digits) */
  digits: string;
  /** Formatted multi-line string for easy visual comparison */
  formatted: string;
  /** Short 12-char hex fingerprint */
  shortHex: string;
  /** Compact 4-symbol visual emoji fingerprint */
  emojiDigest: string;
  /** Compact payload suitable for out-of-band QR code verification */
  qrPayload: string;
}

const FINGERPRINT_EMOJIS = [
  '🔐', '🛡️', '🌿', '⚡', '🔥', '❄️', '🌙', '☀️',
  '🌊', '🦊', '🦉', '🐬', '🍀', '💎', '🧭', '🚀',
  '🎯', '🧩', '🪐', '🔮', '🎧', '🛰️', '🦅', '🌸',
  '🍄', '🐝', '🌋', '🏔️', '⚓', '🔔', '🗝️', '🎨',
];

async function fingerprintForParty(party: PublicIdentity): Promise<Uint8Array> {
  let state = concatBytes(
    utf8ToBytes(`veil-safety-v1|${party.peerId}|`),
    base64UrlToBytes(party.signPublicKey),
    base64UrlToBytes(party.dhPublicKey),
  );
  // Iterated BLAKE2b stretching (512 rounds) for strong binding
  for (let i = 0; i < 512; i++) {
    state = await blake2b(state, 32);
  }
  return state;
}

function bytesTo30Digits(hash: Uint8Array): string {
  const groups: string[] = [];
  for (let i = 0; i < 6; i++) {
    const offset = i * 5;
    const val =
      ((hash[offset] ?? 0) * 2 ** 32 +
        (hash[offset + 1] ?? 0) * 2 ** 24 +
        (hash[offset + 2] ?? 0) * 2 ** 16 +
        (hash[offset + 3] ?? 0) * 2 ** 8 +
        (hash[offset + 4] ?? 0)) %
      100000;
    groups.push(val.toString().padStart(5, '0'));
  }
  return groups.join('');
}

/**
 * Deterministic, symmetric safety number between two public identities.
 * `computeSafetyNumber(alice, bob)` === `computeSafetyNumber(bob, alice)`.
 */
export async function computeSafetyNumber(
  peerA: PublicIdentity,
  peerB: PublicIdentity,
): Promise<SafetyNumber> {
  const [first, second] =
    peerA.peerId <= peerB.peerId ? [peerA, peerB] : [peerB, peerA];

  const [fpFirst, fpSecond] = await Promise.all([
    fingerprintForParty(first),
    fingerprintForParty(second),
  ]);

  const combined = await blake2b(concatBytes(fpFirst, fpSecond), 32);
  const digits = bytesTo30Digits(fpFirst) + bytesTo30Digits(fpSecond);
  const groups: string[] = [];
  for (let i = 0; i < digits.length; i += 5) {
    groups.push(digits.slice(i, i + 5));
  }
  const formatted = [
    groups.slice(0, 4).join(' '),
    groups.slice(4, 8).join(' '),
    groups.slice(8, 12).join(' '),
  ].join('\n');

  const shortHex = bytesToHex(combined.subarray(0, 6)).toUpperCase();
  const emojiDigest = [0, 1, 2, 3]
    .map(
      (i) =>
        FINGERPRINT_EMOJIS[(combined[i] ?? 0) % FINGERPRINT_EMOJIS.length] ?? '🔐',
    )
    .join(' ');

  const qrPayload = JSON.stringify({
    v: 1,
    t: 'veil-verify',
    a: first.peerId,
    b: second.peerId,
    d: digits,
    h: shortHex,
  });

  return { digits, formatted, shortHex, emojiDigest, qrPayload };
}

export function verifySafetyQrPayload(
  qrText: string,
  expected: SafetyNumber,
): boolean {
  try {
    const parsed = JSON.parse(qrText) as {
      v?: number;
      t?: string;
      d?: string;
      h?: string;
    };
    return (
      parsed.v === 1 &&
      parsed.t === 'veil-verify' &&
      parsed.d === expected.digits &&
      parsed.h === expected.shortHex
    );
  } catch {
    return false;
  }
}
