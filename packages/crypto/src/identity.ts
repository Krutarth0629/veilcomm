import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToUtf8,
  utf8ToBytes,
} from './encoding.js';
import { blake2b, getSodium, randomBytes } from './sodium.js';

export interface PublicIdentity {
  peerId: string;
  displayName: string;
  deviceId: string;
  /** Ed25519 public key (base64url) */
  signPublicKey: string;
  /** X25519 public key (base64url) */
  dhPublicKey: string;
  createdAt: number;
}

export interface IdentityKeyPair extends PublicIdentity {
  /** Ed25519 secret key (base64url) */
  signSecretKey: string;
  /** X25519 secret key (base64url) */
  dhSecretKey: string;
}

export interface SignedInvite {
  version: 1;
  inviteId: string;
  nonce: string;
  roomId: string;
  roomName: string;
  inviter: PublicIdentity;
  issuedAt: number;
  expiresAt: number;
  signature: string;
}

export async function derivePeerId(signPublicKeyBytes: Uint8Array): Promise<string> {
  const hash = await blake2b(signPublicKeyBytes, 16);
  return bytesToBase64Url(hash);
}

/**
 * Generates separate Ed25519 (signing) and X25519 (key agreement) identity keypairs.
 * No phone number, email, or central server registration required.
 */
export async function generateIdentity(
  displayName: string,
): Promise<IdentityKeyPair> {
  const s = await getSodium();
  const signKp = s.crypto_sign_keypair();
  const dhKp = s.crypto_box_keypair();
  const deviceIdBytes = await randomBytes(12);
  const peerId = await derivePeerId(signKp.publicKey);

  return {
    peerId,
    displayName: displayName.trim() || 'Anonymous',
    deviceId: bytesToBase64Url(deviceIdBytes),
    signPublicKey: bytesToBase64Url(signKp.publicKey),
    signSecretKey: bytesToBase64Url(signKp.privateKey),
    dhPublicKey: bytesToBase64Url(dhKp.publicKey),
    dhSecretKey: bytesToBase64Url(dhKp.privateKey),
    createdAt: Date.now(),
  };
}

export function toPublicIdentity(identity: IdentityKeyPair): PublicIdentity {
  return {
    peerId: identity.peerId,
    displayName: identity.displayName,
    deviceId: identity.deviceId,
    signPublicKey: identity.signPublicKey,
    dhPublicKey: identity.dhPublicKey,
    createdAt: identity.createdAt,
  };
}

export async function signDetached(
  signSecretKeyB64: string,
  payload: Uint8Array,
): Promise<string> {
  const s = await getSodium();
  const sk = base64UrlToBytes(signSecretKeyB64);
  const sig = s.crypto_sign_detached(payload, sk);
  return bytesToBase64Url(sig);
}

export async function verifyDetached(
  signPublicKeyB64: string,
  payload: Uint8Array,
  signatureB64: string,
): Promise<boolean> {
  try {
    const s = await getSodium();
    const pk = base64UrlToBytes(signPublicKeyB64);
    const sig = base64UrlToBytes(signatureB64);
    return s.crypto_sign_verify_detached(sig, payload, pk);
  } catch {
    return false;
  }
}

function canonicalInviteBytes(
  invite: Omit<SignedInvite, 'signature'>,
): Uint8Array {
  return utf8ToBytes(
    JSON.stringify({
      version: invite.version,
      inviteId: invite.inviteId,
      nonce: invite.nonce,
      roomId: invite.roomId,
      roomName: invite.roomName,
      inviter: {
        peerId: invite.inviter.peerId,
        displayName: invite.inviter.displayName,
        deviceId: invite.inviter.deviceId,
        signPublicKey: invite.inviter.signPublicKey,
        dhPublicKey: invite.inviter.dhPublicKey,
        createdAt: invite.inviter.createdAt,
      },
      issuedAt: invite.issuedAt,
      expiresAt: invite.expiresAt,
    }),
  );
}

export async function createSignedInvite(
  inviter: IdentityKeyPair,
  roomId: string,
  roomName: string,
  ttlMs = 24 * 60 * 60 * 1000,
): Promise<SignedInvite> {
  const now = Date.now();
  const inviteBody: Omit<SignedInvite, 'signature'> = {
    version: 1,
    inviteId: bytesToBase64Url(await randomBytes(9)),
    nonce: bytesToBase64Url(await randomBytes(16)),
    roomId,
    roomName,
    inviter: toPublicIdentity(inviter),
    issuedAt: now,
    expiresAt: now + ttlMs,
  };
  const signature = await signDetached(
    inviter.signSecretKey,
    canonicalInviteBytes(inviteBody),
  );
  return { ...inviteBody, signature };
}

export async function verifySignedInvite(
  invite: SignedInvite,
  now = Date.now(),
): Promise<{ valid: boolean; reason?: string }> {
  if (invite.version !== 1) {
    return { valid: false, reason: 'Unsupported invite version' };
  }
  if (invite.expiresAt < now) {
    return { valid: false, reason: 'Invite has expired' };
  }
  try {
    const derivedId = await derivePeerId(
      base64UrlToBytes(invite.inviter.signPublicKey),
    );
    if (derivedId !== invite.inviter.peerId) {
      return { valid: false, reason: 'Inviter peerId does not match public key' };
    }
  } catch {
    return { valid: false, reason: 'Malformed inviter public key' };
  }
  const { signature, ...body } = invite;
  const ok = await verifyDetached(
    invite.inviter.signPublicKey,
    canonicalInviteBytes(body),
    signature,
  );
  if (!ok) {
    return { valid: false, reason: 'Invalid cryptographic signature' };
  }
  return { valid: true };
}

export function encodeInviteCode(invite: SignedInvite): string {
  const json = JSON.stringify(invite);
  return `veil1_${bytesToBase64Url(utf8ToBytes(json))}`;
}

export function encodeInviteLink(baseUrl: string, invite: SignedInvite): string {
  const cleanBase = baseUrl.split('#')[0] ?? baseUrl;
  return `${cleanBase}#invite=${encodeInviteCode(invite)}`;
}

export function decodeInviteInput(input: string): SignedInvite {
  let token = input.trim();
  const hashIdx = token.indexOf('#invite=');
  if (hashIdx >= 0) {
    token = token.slice(hashIdx + '#invite='.length).split('&')[0] ?? '';
  }
  if (token.startsWith('veil1_')) {
    token = token.slice('veil1_'.length);
  }
  const parsed = JSON.parse(bytesToUtf8(base64UrlToBytes(token))) as SignedInvite;
  if (!parsed || parsed.version !== 1 || !parsed.roomId || !parsed.inviter) {
    throw new Error('Invalid VeilComm invite payload');
  }
  return parsed;
}
