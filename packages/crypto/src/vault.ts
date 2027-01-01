import {
  base64UrlToBytes,
  bytesToBase64Url,
  utf8ToBytes,
} from './encoding.js';
import { decryptJson, encryptJson, type EncryptedBlob } from './cipher.js';
import { getSodium, randomBytes } from './sodium.js';

export interface VaultHeader {
  version: 1;
  salt: string;
  opsLimit: number;
  memLimit: number;
  canary: EncryptedBlob;
}

const CANARY_TEXT = 'VEILCOMM_VAULT_OK_V1';
const DEFAULT_OPS = 2; // crypto_pwhash_OPSLIMIT_INTERACTIVE (fast UX ~150ms in WASM)
const DEFAULT_MEM = 64 * 1024 * 1024; // 64 MiB Argon2id memory-hard cost

/**
 * Derive a 32-byte vault master key from a user passphrase via Argon2id (libsodium-sumo).
 */
export async function deriveVaultKeyArgon2id(
  passphrase: string,
  saltB64?: string,
  opsLimit = DEFAULT_OPS,
  memLimit = DEFAULT_MEM,
): Promise<{ keyB64: string; saltB64: string; opsLimit: number; memLimit: number }> {
  const s = await getSodium();
  const saltBytes = saltB64
    ? base64UrlToBytes(saltB64)
    : await randomBytes(s.crypto_pwhash_SALTBYTES);
  const keyBytes = s.crypto_pwhash(
    32,
    passphrase,
    saltBytes,
    opsLimit,
    memLimit,
    s.crypto_pwhash_ALG_ARGON2ID13,
  );
  return {
    keyB64: bytesToBase64Url(keyBytes),
    saltB64: bytesToBase64Url(saltBytes),
    opsLimit,
    memLimit,
  };
}

export async function createVaultHeader(
  passphrase: string,
  opsLimit = DEFAULT_OPS,
  memLimit = DEFAULT_MEM,
): Promise<{ header: VaultHeader; keyB64: string }> {
  const derived = await deriveVaultKeyArgon2id(
    passphrase,
    undefined,
    opsLimit,
    memLimit,
  );
  const canary = await encryptJson(
    derived.keyB64,
    { ok: CANARY_TEXT },
    'vault-canary-v1',
  );
  return {
    header: {
      version: 1,
      salt: derived.saltB64,
      opsLimit: derived.opsLimit,
      memLimit: derived.memLimit,
      canary,
    },
    keyB64: derived.keyB64,
  };
}

export async function unlockVaultHeader(
  header: VaultHeader,
  passphrase: string,
): Promise<string | null> {
  try {
    const derived = await deriveVaultKeyArgon2id(
      passphrase,
      header.salt,
      header.opsLimit,
      header.memLimit,
    );
    const result = await decryptJson<{ ok: string }>(
      derived.keyB64,
      header.canary,
      'vault-canary-v1',
    );
    if (result.ok !== CANARY_TEXT) return null;
    return derived.keyB64;
  } catch {
    return null;
  }
}

export interface KeyValueBackend {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
  clear(): Promise<void>;
}

/**
 * In-memory backend for unit tests or ephemeral environments without IndexedDB.
 */
export function createMemoryBackend(): KeyValueBackend {
  const map = new Map<string, unknown>();
  return {
    async get<T>(key: string) {
      return map.get(key) as T | undefined;
    },
    async set<T>(key: string, value: T) {
      map.set(key, value);
    },
    async delete(key: string) {
      map.delete(key);
    },
    async keys() {
      return Array.from(map.keys());
    },
    async clear() {
      map.clear();
    },
  };
}

/**
 * IndexedDB backend (zero external dependencies).
 */
export function createIndexedDbBackend(
  dbName: string,
  storeName = 'kv',
): KeyValueBackend {
  let dbPromise: Promise<IDBDatabase> | null = null;

  function openDb(): Promise<IDBDatabase> {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
      });
    }
    return dbPromise;
  }

  return {
    async get<T>(key: string) {
      const db = await openDb();
      return new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
        req.onerror = () => reject(req.error);
      });
    },
    async set<T>(key: string, value: T) {
      const db = await openDb();
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    async delete(key: string) {
      const db = await openDb();
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    async keys() {
      const db = await openDb();
      return new Promise<string[]>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAllKeys();
        req.onsuccess = () => resolve((req.result as IDBValidKey[]).map(String));
        req.onerror = () => reject(req.error);
      });
    },
    async clear() {
      const db = await openDb();
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
  };
}

/**
 * Encrypted local vault store. Every value is XChaCha20-Poly1305 encrypted
 * with the key name bound into AEAD AAD before touching IndexedDB.
 */
export class EncryptedVault {
  constructor(
    private readonly backend: KeyValueBackend,
    private readonly keyB64: string,
  ) {}

  async get<T>(key: string): Promise<T | null> {
    const raw = await this.backend.get<EncryptedBlob>(key);
    if (!raw) return null;
    return decryptJson<T>(this.keyB64, raw, `vault:${key}`);
  }

  async set<T>(key: string, value: T): Promise<void> {
    const blob = await encryptJson(this.keyB64, value, `vault:${key}`);
    await this.backend.set(key, blob);
  }

  async delete(key: string): Promise<void> {
    await this.backend.delete(key);
  }

  async keys(): Promise<string[]> {
    return this.backend.keys();
  }

  async clear(): Promise<void> {
    await this.backend.clear();
  }
}

export function vaultKeyBytesLengthCheck(keyB64: string): boolean {
  try {
    return base64UrlToBytes(keyB64).length === 32 && utf8ToBytes('ok').length === 2;
  } catch {
    return false;
  }
}
