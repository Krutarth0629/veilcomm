import {
  decryptBinaryFrame,
  encryptBinaryFrame,
  generateSymmetricKey,
  sha256Hex,
  sha256MerkleDigest,
} from '@veilcomm/crypto';

/**
 * Chunk size kept at 32 KiB plaintext so WebRTC DataChannel binary frames stay well
 * below cross-browser SCTP limits while sustaining high throughput for multi-GB files.
 */
export const FILE_CHUNK_SIZE = 32 * 1024;
const HIGH_WATER_MARK = 512 * 1024;

export interface FileOfferMeta {
  transferId: string;
  chatId: string;
  fileName: string;
  mimeType: string;
  totalBytes: number;
  totalChunks: number;
  fileKeyB64: string;
  chunkHashes?: string[];
  kind: 'file' | 'image' | 'video' | 'voice' | 'video-note' | 'sticker';
  durationSec?: number;
  spoiler?: boolean;
  snapMode?: string;
  waveform?: number[];
  senderName: string;
  messageId: string;
}

export interface IncomingFileAssembler {
  offer: FileOfferMeta;
  receivedChunks: Map<number, Uint8Array>;
  chunkHashes: string[];
  receivedBytes: number;
  paused: boolean;
}

export async function createFileOffer(
  chatId: string,
  file: Blob,
  fileName: string,
  kind: FileOfferMeta['kind'],
  senderName: string,
  messageId: string,
  extras?: Partial<Pick<FileOfferMeta, 'durationSec' | 'spoiler' | 'snapMode' | 'waveform'>>,
): Promise<FileOfferMeta> {
  const fileKeyB64 = await generateSymmetricKey();
  const totalBytes = file.size;
  const totalChunks = Math.max(1, Math.ceil(totalBytes / FILE_CHUNK_SIZE));
  const transferId = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return {
    transferId,
    chatId,
    fileName,
    mimeType: file.type || 'application/octet-stream',
    totalBytes,
    totalChunks,
    fileKeyB64,
    kind,
    senderName,
    messageId,
    ...extras,
  };
}

/**
 * Streams a Blob/File as encrypted binary WebRTC DataChannel frames with backpressure
 * throttling, pause/resume support, and per-chunk SHA-256 Merkle integrity digest.
 */
export async function sendEncryptedFileChunks(params: {
  offer: FileOfferMeta;
  blob: Blob;
  sendFrame: (frame: ArrayBuffer) => boolean;
  waitForDrain: (maxBuffered: number) => Promise<void>;
  getBufferedAmount: () => number;
  isPaused: () => boolean;
  isCancelled: () => boolean;
  onProgress: (sentBytes: number) => void;
}): Promise<{ sha256: string; completed: boolean }> {
  const {
    offer,
    blob,
    sendFrame,
    waitForDrain,
    getBufferedAmount,
    isPaused,
    isCancelled,
    onProgress,
  } = params;

  const chunkHashes: string[] = [];
  let sentBytes = 0;

  for (let i = 0; i < offer.totalChunks; i++) {
    if (isCancelled()) return { sha256: '', completed: false };

    while (isPaused()) {
      if (isCancelled()) return { sha256: '', completed: false };
      await new Promise((r) => window.setTimeout(r, 150));
    }

    if (getBufferedAmount() > HIGH_WATER_MARK) {
      await waitForDrain(HIGH_WATER_MARK / 2);
    }

    const start = i * FILE_CHUNK_SIZE;
    const end = Math.min(start + FILE_CHUNK_SIZE, blob.size);
    const slice = blob.slice(start, end);
    const plainBytes = new Uint8Array(await slice.arrayBuffer());
    const chunkHash = await sha256Hex(plainBytes);
    chunkHashes.push(chunkHash);

    const frame = await encryptBinaryFrame(
      offer.fileKeyB64,
      offer.transferId,
      i,
      plainBytes,
    );
    const buffer = frame.buffer.slice(
      frame.byteOffset,
      frame.byteOffset + frame.byteLength,
    ) as ArrayBuffer;
    const ok = sendFrame(buffer);
    if (!ok) {
      return { sha256: '', completed: false };
    }
    sentBytes += plainBytes.byteLength;
    onProgress(sentBytes);
  }

  const sha256 =
    offer.totalChunks === 1
      ? chunkHashes[0] ?? (await sha256Hex(new Uint8Array()))
      : await sha256MerkleDigest(chunkHashes);
  return { sha256, completed: true };
}

export async function receiveAndDecryptBinaryFrame(
  assembler: IncomingFileAssembler,
  raw: ArrayBuffer,
): Promise<{ chunkIndex: number; complete: boolean; byteLength: number }> {
  const frame = new Uint8Array(raw);
  const { transferId, chunkIndex, data } = await decryptBinaryFrame(
    assembler.offer.fileKeyB64,
    frame,
  );
  if (transferId !== assembler.offer.transferId) {
    throw new Error('Transfer ID mismatch on binary chunk');
  }
  if (!assembler.receivedChunks.has(chunkIndex)) {
    assembler.receivedChunks.set(chunkIndex, data);
    assembler.chunkHashes[chunkIndex] = await sha256Hex(data);
    assembler.receivedBytes += data.byteLength;
  }
  return {
    chunkIndex,
    complete: assembler.receivedChunks.size >= assembler.offer.totalChunks,
    byteLength: data.byteLength,
  };
}

export async function finalizeIncomingFile(
  assembler: IncomingFileAssembler,
  expectedSha256?: string,
): Promise<{ blob: Blob; sha256: string; verified: boolean }> {
  const parts: BlobPart[] = [];
  const orderedHashes: string[] = [];
  for (let i = 0; i < assembler.offer.totalChunks; i++) {
    const chunk = assembler.receivedChunks.get(i);
    if (!chunk) {
      throw new Error(`Missing chunk ${i} in file transfer ${assembler.offer.transferId}`);
    }
    const copy = new Uint8Array(chunk.byteLength);
    copy.set(chunk);
    parts.push(copy.buffer);
    orderedHashes.push(assembler.chunkHashes[i] ?? (await sha256Hex(chunk)));
  }
  const actualSha =
    assembler.offer.totalChunks === 1
      ? orderedHashes[0] ?? (await sha256Hex(new Uint8Array()))
      : await sha256MerkleDigest(orderedHashes);
  const verified = !expectedSha256 || expectedSha256 === actualSha;
  return {
    blob: new Blob(parts, { type: assembler.offer.mimeType }),
    sha256: actualSha,
    verified,
  };
}
