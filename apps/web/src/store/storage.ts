import {
  ChunkedMediaStore,
  createIndexedDbBackend,
  createVaultHeader,
  EncryptedVault,
  unlockVaultHeader,
  type IdentityKeyPair,
  type RatchetSession,
  type VaultHeader,
} from '@veilcomm/crypto';
import type {
  ChatMessage,
  CustomSticker,
  NetworkSettings,
  PeerRecord,
  SavedGalleryItem,
  StoryItem,
  TextChannel,
} from '../types';

export interface VaultStateSnapshot {
  identity: IdentityKeyPair;
  peers: Record<string, PeerRecord>;
  ratchets: Record<string, RatchetSession>;
  textChannels: TextChannel[];
  messages: Record<string, ChatMessage[]>;
  stories: StoryItem[];
  gallery: SavedGalleryItem[];
  stickers: CustomSticker[];
  network: NetworkSettings;
  unread: Record<string, number>;
}

/**
 * Supports `?profile=<name>` URL query parameter so users can open two tabs
 * (e.g. Alice & Bob) in the exact same browser without overwriting each other's
 * encrypted vault keys!
 */
export function getActiveProfileNamespace(): string {
  if (typeof window === 'undefined') return 'default';
  const param = new URLSearchParams(window.location.search).get('profile');
  if (!param) return 'default';
  return (
    param
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '')
      .slice(0, 24) || 'default'
  );
}

function getHeaderKey(profile: string): string {
  return `veilcomm-vault-header-${profile}-v1`;
}

function getVaultDbName(profile: string): string {
  return `veilcomm-vault-${profile}-v1`;
}

function getMediaDbName(profile: string): string {
  return `veilcomm-media-${profile}-v1`;
}

export function loadVaultHeader(profile: string): VaultHeader | null {
  try {
    const raw = localStorage.getItem(getHeaderKey(profile));
    if (!raw) return null;
    return JSON.parse(raw) as VaultHeader;
  } catch {
    return null;
  }
}

export function saveVaultHeader(profile: string, header: VaultHeader): void {
  localStorage.setItem(getHeaderKey(profile), JSON.stringify(header));
}

export function clearVaultProfile(profile: string): void {
  localStorage.removeItem(getHeaderKey(profile));
  try {
    indexedDB.deleteDatabase(getVaultDbName(profile));
    indexedDB.deleteDatabase(getMediaDbName(profile));
  } catch {
    // ignore
  }
}

export async function createUnlockedVault(
  profile: string,
  passphrase: string,
): Promise<{ vault: EncryptedVault; media: ChunkedMediaStore; keyB64: string }> {
  // Argon2id interactive cost (32 MiB in-browser balances strong GPU resistance with snappy mobile/WASM UX).
  const { header, keyB64 } = await createVaultHeader(
    passphrase,
    2,
    32 * 1024 * 1024,
  );
  saveVaultHeader(profile, header);
  const vault = new EncryptedVault(
    createIndexedDbBackend(getVaultDbName(profile)),
    keyB64,
  );
  const media = new ChunkedMediaStore(keyB64, getMediaDbName(profile));
  return { vault, media, keyB64 };
}

export async function unlockExistingVault(
  profile: string,
  passphrase: string,
): Promise<{ vault: EncryptedVault; media: ChunkedMediaStore; keyB64: string } | null> {
  const header = loadVaultHeader(profile);
  if (!header) return null;
  const keyB64 = await unlockVaultHeader(header, passphrase);
  if (!keyB64) return null;
  const vault = new EncryptedVault(
    createIndexedDbBackend(getVaultDbName(profile)),
    keyB64,
  );
  const media = new ChunkedMediaStore(keyB64, getMediaDbName(profile));
  return { vault, media, keyB64 };
}
