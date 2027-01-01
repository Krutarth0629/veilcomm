import { base64UrlToBytes } from './encoding.js';
import { decryptBytes, encryptBytes } from './cipher.js';
import { utf8ToBytes } from './encoding.js';

export interface StoredMediaMeta {
  id: string;
  mimeType: string;
  fileName: string;
  chunkCount: number;
  totalBytes: number;
  createdAt: number;
  backend: 'opfs' | 'idb';
}

interface EncryptedIdbChunk {
  nonce: Uint8Array;
  ciphertext: Uint8Array;
}

const DEFAULT_MEDIA_DB = 'veilcomm-media-chunks-v1';

function isOpfsAvailable(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.storage) &&
    typeof navigator.storage.getDirectory === 'function'
  );
}

/**
 * Chunked local media store for unlimited-length video & unlimited photo capture.
 * Streams encrypted binary chunks directly to OPFS (preferred) or IndexedDB chunks
 * so long recordings never accumulate unbounded Buffers in RAM.
 */
export class ChunkedMediaStore {
  private readonly metaDbName: string;
  private readonly vaultKeyBytes: Uint8Array;
  private metaDbPromise: Promise<IDBDatabase> | null = null;

  constructor(vaultKeyB64: string, dbName = DEFAULT_MEDIA_DB) {
    this.vaultKeyBytes = base64UrlToBytes(vaultKeyB64);
    this.metaDbName = dbName;
  }

  private openDb(): Promise<IDBDatabase> {
    if (!this.metaDbPromise) {
      this.metaDbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(this.metaDbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('meta')) {
            db.createObjectStore('meta', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('chunks')) {
            db.createObjectStore('chunks');
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return this.metaDbPromise;
  }

  private chunkAad(id: string, index: number): Uint8Array {
    return utf8ToBytes(`veil-local-media-v1|${id}|${index}`);
  }

  private async getOpfsDir(): Promise<FileSystemDirectoryHandle | null> {
    if (!isOpfsAvailable()) return null;
    try {
      const root = await navigator.storage.getDirectory();
      return await root.getDirectoryHandle('veilcomm-media', { create: true });
    } catch {
      return null;
    }
  }

  async putMeta(meta: StoredMediaMeta): Promise<void> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put(meta);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getMeta(id: string): Promise<StoredMediaMeta | null> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readonly');
      const req = tx.objectStore('meta').get(id);
      req.onsuccess = () => resolve((req.result as StoredMediaMeta | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  async listMeta(): Promise<StoredMediaMeta[]> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readonly');
      const req = tx.objectStore('meta').getAll();
      req.onsuccess = () => {
        const list = (req.result as StoredMediaMeta[]) ?? [];
        list.sort((a, b) => b.createdAt - a.createdAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async beginStream(
    id: string,
    mimeType: string,
    fileName: string,
  ): Promise<StoredMediaMeta> {
    const opfs = await this.getOpfsDir();
    const backend: 'opfs' | 'idb' = opfs ? 'opfs' : 'idb';
    if (opfs) {
      await opfs.getDirectoryHandle(id, { create: true });
    }
    const meta: StoredMediaMeta = {
      id,
      mimeType,
      fileName,
      chunkCount: 0,
      totalBytes: 0,
      createdAt: Date.now(),
      backend,
    };
    await this.putMeta(meta);
    return meta;
  }

  async appendChunk(
    meta: StoredMediaMeta,
    plainBytes: Uint8Array,
  ): Promise<StoredMediaMeta> {
    const index = meta.chunkCount;
    const aad = this.chunkAad(meta.id, index);
    const { nonce, ciphertext } = await encryptBytes(
      this.vaultKeyBytes,
      plainBytes,
      aad,
    );

    if (meta.backend === 'opfs') {
      const opfs = await this.getOpfsDir();
      if (!opfs) {
        throw new Error('OPFS directory unavailable');
      }
      const itemDir = await opfs.getDirectoryHandle(meta.id, { create: true });
      const fileHandle = await itemDir.getFileHandle(`${index}.enc`, {
        create: true,
      });
      const writable = await fileHandle.createWritable();
      const packed = new Uint8Array(nonce.length + ciphertext.length);
      packed.set(nonce, 0);
      packed.set(ciphertext, nonce.length);
      await writable.write(packed);
      await writable.close();
    } else {
      const db = await this.openDb();
      const rec: EncryptedIdbChunk = { nonce, ciphertext };
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('chunks', 'readwrite');
        tx.objectStore('chunks').put(rec, `${meta.id}:${index}`);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }

    const updated: StoredMediaMeta = {
      ...meta,
      chunkCount: index + 1,
      totalBytes: meta.totalBytes + plainBytes.byteLength,
    };
    await this.putMeta(updated);
    return updated;
  }

  async readChunk(meta: StoredMediaMeta, index: number): Promise<Uint8Array> {
    const aad = this.chunkAad(meta.id, index);
    if (meta.backend === 'opfs') {
      const opfs = await this.getOpfsDir();
      if (!opfs) throw new Error('OPFS directory unavailable');
      const itemDir = await opfs.getDirectoryHandle(meta.id);
      const fileHandle = await itemDir.getFileHandle(`${index}.enc`);
      const file = await fileHandle.getFile();
      const packed = new Uint8Array(await file.arrayBuffer());
      const nonce = packed.subarray(0, 24);
      const ciphertext = packed.subarray(24);
      return decryptBytes(this.vaultKeyBytes, nonce, ciphertext, aad);
    }
    const db = await this.openDb();
    const rec = await new Promise<EncryptedIdbChunk | undefined>((resolve, reject) => {
      const tx = db.transaction('chunks', 'readonly');
      const req = tx.objectStore('chunks').get(`${meta.id}:${index}`);
      req.onsuccess = () => resolve(req.result as EncryptedIdbChunk | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!rec) {
      throw new Error(`Missing encrypted chunk ${index} for media ${meta.id}`);
    }
    return decryptBytes(this.vaultKeyBytes, rec.nonce, rec.ciphertext, aad);
  }

  async readAsBlob(id: string): Promise<Blob | null> {
    const meta = await this.getMeta(id);
    if (!meta) return null;
    const parts: BlobPart[] = [];
    for (let i = 0; i < meta.chunkCount; i++) {
      const chunk = await this.readChunk(meta, i);
      const copy = new Uint8Array(chunk.byteLength);
      copy.set(chunk);
      parts.push(copy.buffer);
    }
    return new Blob(parts, { type: meta.mimeType });
  }

  async saveWholeBlob(
    id: string,
    blob: Blob,
    fileName: string,
    chunkSize = 512 * 1024,
  ): Promise<StoredMediaMeta> {
    let meta = await this.beginStream(
      id,
      blob.type || 'application/octet-stream',
      fileName,
    );
    let offset = 0;
    while (offset < blob.size) {
      const slice = blob.slice(offset, offset + chunkSize);
      const bytes = new Uint8Array(await slice.arrayBuffer());
      meta = await this.appendChunk(meta, bytes);
      offset += slice.size;
    }
    return meta;
  }

  async deleteMedia(id: string): Promise<void> {
    const meta = await this.getMeta(id);
    if (meta?.backend === 'opfs') {
      const opfs = await this.getOpfsDir();
      if (opfs) {
        try {
          await opfs.removeEntry(id, { recursive: true });
        } catch {
          // already removed
        }
      }
    } else if (meta) {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('chunks', 'readwrite');
        const store = tx.objectStore('chunks');
        for (let i = 0; i < meta.chunkCount; i++) {
          store.delete(`${id}:${i}`);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}
