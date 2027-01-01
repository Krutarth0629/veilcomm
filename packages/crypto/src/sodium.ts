import sodium from 'libsodium-wrappers-sumo';

export type SodiumInstance = typeof sodium;

let initPromise: Promise<SodiumInstance> | null = null;

/**
 * Initialize the audited libsodium WebAssembly runtime exactly once.
 * Uses the `sumo` build so Argon2id (`crypto_pwhash`) is available.
 */
export async function getSodium(): Promise<SodiumInstance> {
  if (!initPromise) {
    initPromise = (async () => {
      await sodium.ready;
      return sodium;
    })();
  }
  return initPromise;
}

export async function randomBytes(length: number): Promise<Uint8Array> {
  const s = await getSodium();
  return s.randombytes_buf(length);
}

export async function blake2b(
  data: Uint8Array,
  outputLength = 32,
  key?: Uint8Array,
): Promise<Uint8Array> {
  const s = await getSodium();
  return s.crypto_generichash(outputLength, data, key ?? null);
}

export interface StreamingHasher {
  update(chunk: Uint8Array): void;
  finalHex(): string;
}

export async function createBlake2bStream(
  outputLength = 32,
): Promise<StreamingHasher> {
  const s = await getSodium();
  const state = s.crypto_generichash_init(null, outputLength);
  return {
    update(chunk: Uint8Array) {
      s.crypto_generichash_update(state, chunk);
    },
    finalHex() {
      const digest = s.crypto_generichash_final(state, outputLength);
      let hex = '';
      for (let i = 0; i < digest.length; i++) {
        hex += (digest[i] ?? 0).toString(16).padStart(2, '0');
      }
      return hex;
    },
  };
}
