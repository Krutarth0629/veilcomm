import { describe, expect, it, beforeAll } from 'vitest';
import 'fake-indexeddb/auto';
import {
  generateIdentity,
  toPublicIdentity,
  createSignedInvite,
  verifySignedInvite,
  encodeInviteLink,
  decodeInviteInput,
  generateSymmetricKey,
  encryptJson,
  decryptJson,
  encryptFileChunk,
  decryptFileChunk,
  encryptBinaryFrame,
  decryptBinaryFrame,
  sha256Hex,
  sha256MerkleDigest,
  initRatchetSession,
  ratchetEncryptText,
  ratchetDecryptText,
  computeSafetyNumber,
  verifySafetyQrPayload,
  createVaultHeader,
  unlockVaultHeader,
  createMemoryBackend,
  EncryptedVault,
  ChunkedMediaStore,
  utf8ToBytes,
  bytesToUtf8,
  getSodium,
} from '../src/index.js';

describe('@veilcomm/crypto', () => {
  beforeAll(async () => {
    await getSodium();
  });

  it('generates Ed25519 + X25519 identities and validates signed invites', async () => {
    const alice = await generateIdentity('Alice');
    const invite = await createSignedInvite(alice, 'room-alpha', 'Alpha Crew');
    const link = encodeInviteLink('https://veilcomm.pages.dev/', invite);
    const decoded = decodeInviteInput(link);
    const check = await verifySignedInvite(decoded);
    expect(check.valid).toBe(true);
    expect(decoded.roomId).toBe('room-alpha');
    expect(decoded.inviter.peerId).toBe(alice.peerId);

    // Tampering rejects signature
    const tampered = { ...decoded, roomName: 'Evil Room' };
    const tamperedCheck = await verifySignedInvite(tampered);
    expect(tamperedCheck.valid).toBe(false);

    // Expiry rejects invite
    const expiredCheck = await verifySignedInvite(decoded, invite.expiresAt + 1);
    expect(expiredCheck.valid).toBe(false);
  });

  it('round-trips JSON AEAD encryption and rejects tampering/wrong AAD', async () => {
    const key = await generateSymmetricKey();
    const payload = { msg: 'Hello VeilComm 🔐', ts: 12345 };
    const blob = await encryptJson(key, payload, 'chat:1');
    const decrypted = await decryptJson<typeof payload>(key, blob, 'chat:1');
    expect(decrypted).toEqual(payload);

    await expect(decryptJson(key, blob, 'chat:2')).rejects.toThrow();
    const wrongKey = await generateSymmetricKey();
    await expect(decryptJson(wrongKey, blob, 'chat:1')).rejects.toThrow();

    const flipped = blob.ciphertext.slice(0, -2) + (blob.ciphertext.endsWith('AA') ? 'BB' : 'AA');
    await expect(
      decryptJson(key, { ...blob, ciphertext: flipped }, 'chat:1'),
    ).rejects.toThrow();
  });

  it('encrypts/decrypts binary file chunks and binary frames with AAD binding', async () => {
    const fileKey = await generateSymmetricKey();
    const transferId = 'tx-multi-gb-1';
    const raw = new Uint8Array(64 * 1024);
    for (let i = 0; i < raw.length; i++) raw[i] = i % 251;

    const pkt = await encryptFileChunk(fileKey, transferId, 3, raw);
    const out = await decryptFileChunk(fileKey, pkt);
    expect(out).toEqual(raw);

    // Wrong chunkIndex fails authentication
    await expect(
      decryptFileChunk(fileKey, { ...pkt, chunkIndex: 4 }),
    ).rejects.toThrow();

    // Wrong transferId fails authentication
    await expect(
      decryptFileChunk(fileKey, { ...pkt, transferId: 'other' }),
    ).rejects.toThrow();

    // Binary wire frame round-trip
    const frame = await encryptBinaryFrame(fileKey, transferId, 0, raw);
    const decoded = await decryptBinaryFrame(fileKey, frame);
    expect(decoded.transferId).toBe(transferId);
    expect(decoded.chunkIndex).toBe(0);
    expect(decoded.data).toEqual(raw);

    const h1 = await sha256Hex(raw);
    expect(h1).toHaveLength(64);
    const root = await sha256MerkleDigest([h1, h1]);
    expect(root).toHaveLength(64);
  });

  it('performs forward-secret DH ratcheting, simultaneous sends, out-of-order, tamper & replay rejection', async () => {
    const aliceId = await generateIdentity('Alice');
    const bobId = await generateIdentity('Bob');

    let alice = await initRatchetSession(aliceId, toPublicIdentity(bobId));
    let bob = await initRatchetSession(bobId, toPublicIdentity(aliceId));

    // Simultaneous first messages (epoch 0 both ways)
    const a0 = await ratchetEncryptText(alice, 'alice-first');
    alice = a0.session;
    const b0 = await ratchetEncryptText(bob, 'bob-first');
    bob = b0.session;

    const bobGotA0 = await ratchetDecryptText(bob, a0.envelope);
    bob = bobGotA0.session;
    expect(bobGotA0.text).toBe('alice-first');

    const aliceGotB0 = await ratchetDecryptText(alice, b0.envelope);
    alice = aliceGotB0.session;
    expect(aliceGotB0.text).toBe('bob-first');

    // Out-of-order burst after DH step
    const a1 = await ratchetEncryptText(alice, 'msg-1');
    alice = a1.session;
    const a2 = await ratchetEncryptText(alice, 'msg-2');
    alice = a2.session;
    const a3 = await ratchetEncryptText(alice, 'msg-3');
    alice = a3.session;

    // Deliver 3, then 1, then 2
    const r3 = await ratchetDecryptText(bob, a3.envelope);
    bob = r3.session;
    expect(r3.text).toBe('msg-3');
    const r1 = await ratchetDecryptText(bob, a1.envelope);
    bob = r1.session;
    expect(r1.text).toBe('msg-1');
    const r2 = await ratchetDecryptText(bob, a2.envelope);
    bob = r2.session;
    expect(r2.text).toBe('msg-2');

    // Replay rejection
    await expect(ratchetDecryptText(bob, a2.envelope)).rejects.toThrow(/replay|Duplicate/i);

    // Header tamper rejection
    const a4 = await ratchetEncryptText(alice, 'secret-4');
    alice = a4.session;
    await expect(
      ratchetDecryptText(bob, { ...a4.envelope, msgNum: a4.envelope.msgNum + 1 }),
    ).rejects.toThrow();

    // Multi-turn alternating DH ratchets (rotates ephemeral X25519 keys)
    const initialAliceDh = a0.envelope.dhPub;
    for (let turn = 0; turn < 6; turn++) {
      const aMsg = await ratchetEncryptText(alice, `a-turn-${turn}`);
      alice = aMsg.session;
      const bDec = await ratchetDecryptText(bob, aMsg.envelope);
      bob = bDec.session;
      expect(bDec.text).toBe(`a-turn-${turn}`);

      const bMsg = await ratchetEncryptText(bob, `b-turn-${turn}`);
      bob = bMsg.session;
      const aDec = await ratchetDecryptText(alice, bMsg.envelope);
      alice = aDec.session;
      expect(aDec.text).toBe(`b-turn-${turn}`);
    }
    expect(alice.localDh.publicKey).not.toBe(initialAliceDh);
  });

  it('computes symmetric deterministic safety numbers and verifies QR payloads', async () => {
    const alice = await generateIdentity('Alice');
    const bob = await generateIdentity('Bob');
    const charlie = await generateIdentity('Charlie');

    const ab = await computeSafetyNumber(toPublicIdentity(alice), toPublicIdentity(bob));
    const ba = await computeSafetyNumber(toPublicIdentity(bob), toPublicIdentity(alice));
    const ac = await computeSafetyNumber(toPublicIdentity(alice), toPublicIdentity(charlie));

    expect(ab.digits).toHaveLength(60);
    expect(ab.digits).toBe(ba.digits);
    expect(ab.shortHex).toBe(ba.shortHex);
    expect(ab.emojiDigest).toBe(ba.emojiDigest);
    expect(ab.digits).not.toBe(ac.digits);

    expect(verifySafetyQrPayload(ba.qrPayload, ab)).toBe(true);
    expect(verifySafetyQrPayload(ac.qrPayload, ab)).toBe(false);
  });

  it('locks and unlocks EncryptedVault with Argon2id passphrase and stores chunked media', async () => {
    // Lower memory cost strictly inside unit test for fast CI; production uses 64 MiB default.
    const { header, keyB64 } = await createVaultHeader('correct-horse-battery', 1, 8192);
    expect(await unlockVaultHeader(header, 'wrong-passphrase')).toBeNull();
    expect(await unlockVaultHeader(header, 'correct-horse-battery')).toBe(keyB64);

    const vault = new EncryptedVault(createMemoryBackend(), keyB64);
    await vault.set('profile', { name: 'Alice', secretNote: 'top secret' });
    const loaded = await vault.get<{ name: string; secretNote: string }>('profile');
    expect(loaded).toEqual({ name: 'Alice', secretNote: 'top secret' });

    const mediaStore = new ChunkedMediaStore(keyB64, 'veil-test-media-' + Date.now());
    let meta = await mediaStore.beginStream('vid-1', 'video/webm', 'clip.webm');
    meta = await mediaStore.appendChunk(meta, utf8ToBytes('chunk-one-'));
    meta = await mediaStore.appendChunk(meta, utf8ToBytes('chunk-two'));
    expect(meta.chunkCount).toBe(2);
    const blob = await mediaStore.readAsBlob('vid-1');
    expect(blob).not.toBeNull();
    expect(bytesToUtf8(new Uint8Array(await blob!.arrayBuffer()))).toBe('chunk-one-chunk-two');
    await mediaStore.deleteMedia('vid-1');
    expect(await mediaStore.readAsBlob('vid-1')).toBeNull();
  });
});
