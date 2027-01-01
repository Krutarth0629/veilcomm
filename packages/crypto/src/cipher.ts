import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToUtf8,
  concatBytes,
  utf8ToBytes,
} from './encoding.js';
import { blake2b, getSodium, randomBytes } from './sodium.js';

export interface EncryptedBlob {
  /** Base64url 24-byte nonce */
  nonce: string;
  /** Base64url ciphertext + Poly1305 tag */
  ciphertext: string;
}

export interface EncryptedChunkPacket {
  transferId: string;
  chunkIndex: number;
  nonce: string;
  ciphertext: string;
}

export async function generateSymmetricKey(): Promise<string> {
  const bytes = await randomBytes(32);
  return bytesToBase64Url(bytes);
}

/**
 * XChaCha20-Poly1305-IETF authenticated encryption (192-bit random nonce).
 */
export async function encryptBytes(
  keyBytes: Uint8Array,
  plaintext: Uint8Array,
  aad?: Uint8Array,
): Promise<{ nonce: Uint8Array; ciphertext: Uint8Array }> {
  const s = await getSodium();
  if (keyBytes.length !== s.crypto_aead_xchacha20poly1305_ietf_KEYBYTES) {
    throw new Error('Key must be 32 bytes for XChaCha20-Poly1305');
  }
  const nonce = s.randombytes_buf(s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const ciphertext = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
    plaintext,
    aad ?? null,
    null,
    nonce,
    keyBytes,
  );
  return { nonce, ciphertext };
}

export async function decryptBytes(
  keyBytes: Uint8Array,
  nonce: Uint8Array,
  ciphertext: Uint8Array,
  aad?: Uint8Array,
): Promise<Uint8Array> {
  const s = await getSodium();
  if (keyBytes.length !== s.crypto_aead_xchacha20poly1305_ietf_KEYBYTES) {
    throw new Error('Key must be 32 bytes for XChaCha20-Poly1305');
  }
  return s.crypto_aead_xchacha20poly1305_ietf_decrypt(
    null,
    ciphertext,
    aad ?? null,
    nonce,
    keyBytes,
  );
}

export async function encryptJson<T>(
  keyB64: string,
  value: T,
  aadText?: string,
): Promise<EncryptedBlob> {
  const key = base64UrlToBytes(keyB64);
  const plaintext = utf8ToBytes(JSON.stringify(value));
  const aad = aadText ? utf8ToBytes(aadText) : undefined;
  const { nonce, ciphertext } = await encryptBytes(key, plaintext, aad);
  return {
    nonce: bytesToBase64Url(nonce),
    ciphertext: bytesToBase64Url(ciphertext),
  };
}

export async function decryptJson<T>(
  keyB64: string,
  blob: EncryptedBlob,
  aadText?: string,
): Promise<T> {
  const key = base64UrlToBytes(keyB64);
  const nonce = base64UrlToBytes(blob.nonce);
  const ciphertext = base64UrlToBytes(blob.ciphertext);
  const aad = aadText ? utf8ToBytes(aadText) : undefined;
  const plaintext = await decryptBytes(key, nonce, ciphertext, aad);
  return JSON.parse(bytesToUtf8(plaintext)) as T;
}

function buildChunkAad(transferId: string, chunkIndex: number): Uint8Array {
  return utf8ToBytes(`veilcomm-chunk-v1|${transferId}|${chunkIndex}`);
}

/**
 * Encrypt a single binary file/media chunk with transferId + chunkIndex bound into AAD
 * so chunks cannot be swapped, reordered, or forged across transfers.
 */
export async function encryptFileChunk(
  fileKeyB64: string,
  transferId: string,
  chunkIndex: number,
  plainChunk: Uint8Array,
): Promise<EncryptedChunkPacket> {
  const key = base64UrlToBytes(fileKeyB64);
  const aad = buildChunkAad(transferId, chunkIndex);
  const { nonce, ciphertext } = await encryptBytes(key, plainChunk, aad);
  return {
    transferId,
    chunkIndex,
    nonce: bytesToBase64Url(nonce),
    ciphertext: bytesToBase64Url(ciphertext),
  };
}

export async function decryptFileChunk(
  fileKeyB64: string,
  packet: EncryptedChunkPacket,
): Promise<Uint8Array> {
  const key = base64UrlToBytes(fileKeyB64);
  const aad = buildChunkAad(packet.transferId, packet.chunkIndex);
  return decryptBytes(
    key,
    base64UrlToBytes(packet.nonce),
    base64UrlToBytes(packet.ciphertext),
    aad,
  );
}

/**
 * Binary wire framing for fast chunked DataChannel transfer (avoids base64 overhead).
 * Layout: [4-byte BE headerLen][UTF-8 JSON meta][24-byte nonce][ciphertext+tag]
 */
export async function encryptBinaryFrame(
  fileKeyB64: string,
  transferId: string,
  chunkIndex: number,
  plainChunk: Uint8Array,
): Promise<Uint8Array> {
  const key = base64UrlToBytes(fileKeyB64);
  const aad = buildChunkAad(transferId, chunkIndex);
  const { nonce, ciphertext } = await encryptBytes(key, plainChunk, aad);
  const metaBytes = utf8ToBytes(JSON.stringify({ transferId, chunkIndex }));
  const lenBytes = new Uint8Array(4);
  new DataView(lenBytes.buffer).setUint32(0, metaBytes.length, false);
  return concatBytes(lenBytes, metaBytes, nonce, ciphertext);
}

export async function decryptBinaryFrame(
  fileKeyB64: string,
  frame: Uint8Array,
): Promise<{ transferId: string; chunkIndex: number; data: Uint8Array }> {
  if (frame.length < 4 + 24 + 16) {
    throw new Error('Encrypted binary frame truncated');
  }
  const metaLen = new DataView(
    frame.buffer,
    frame.byteOffset,
    4,
  ).getUint32(0, false);
  const metaStart = 4;
  const nonceStart = metaStart + metaLen;
  const cipherStart = nonceStart + 24;
  if (frame.length < cipherStart + 16) {
    throw new Error('Encrypted binary frame header out of bounds');
  }
  const meta = JSON.parse(
    bytesToUtf8(frame.subarray(metaStart, nonceStart)),
  ) as { transferId: string; chunkIndex: number };
  const nonce = frame.subarray(nonceStart, cipherStart);
  const ciphertext = frame.subarray(cipherStart);
  const aad = buildChunkAad(meta.transferId, meta.chunkIndex);
  const key = base64UrlToBytes(fileKeyB64);
  const data = await decryptBytes(key, nonce, ciphertext, aad);
  return { transferId: meta.transferId, chunkIndex: meta.chunkIndex, data };
}

/**
 * Derive a deterministic shared group channel key seed for a room invite.
 * Real group keys are random 32-byte keys distributed strictly over pairwise E2EE channels.
 */
export async function deriveRoomBootstrapKey(
  roomId: string,
  roomSecretB64: string,
): Promise<string> {
  const secret = base64UrlToBytes(roomSecretB64);
  const info = utf8ToBytes(`veilcomm-room-v1|${roomId}`);
  const derived = await blake2b(concatBytes(secret, info), 32);
  return bytesToBase64Url(derived);
}

/**
 * Standard SHA-256 hex digest using native Web Crypto (works in browser, Tauri, and Node 20+).
 */
export async function sha256Hex(data: Uint8Array): Promise<string> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Streaming-safe SHA-256 digest over ordered chunk hashes (constant RAM for multi-GB files).
 */
export async function sha256MerkleDigest(chunkDigestsHex: string[]): Promise<string> {
  return sha256Hex(utf8ToBytes(chunkDigestsHex.join(':')));
}
