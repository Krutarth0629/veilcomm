import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToUtf8,
  concatBytes,
  utf8ToBytes,
} from './encoding.js';
import { decryptBytes, encryptBytes } from './cipher.js';
import type { IdentityKeyPair, PublicIdentity } from './identity.js';
import { blake2b, getSodium } from './sodium.js';

export interface RatchetEnvelope {
  version: 1;
  senderPeerId: string;
  recipientPeerId: string;
  /** Sender's current ephemeral X25519 public key (base64url) */
  dhPub: string;
  /** Remote ephemeral X25519 pubkey that this send chain mixed in ("" for epoch 0 static root) */
  ackedRemoteDhPub: string;
  /** Monotonic message counter within the current send chain */
  msgNum: number;
  /** XChaCha20-Poly1305 nonce (base64url) */
  nonce: string;
  /** Ciphertext + Poly1305 tag (base64url) */
  ciphertext: string;
}

interface StoredDhPair {
  publicKey: string;
  secretKey: string;
}

interface SkippedKeyEntry {
  key: string; // `${senderDhPub}|${ackedRemoteDhPub}|${msgNum}`
  messageKey: string; // base64url 32 bytes
  createdAt: number;
}

export interface RatchetSession {
  localPeerId: string;
  remotePeerId: string;
  remoteSignPublicKey: string;
  /** Base X25519 static-static root key (32 bytes base64url) */
  baseRootKey: string;
  /** Active outgoing ephemeral DH keypair */
  localDh: StoredDhPair;
  /** Recent local DH pairs kept briefly until acknowledged by peer (max 6) */
  localDhHistory: StoredDhPair[];
  /** Currently active outgoing acked remote DH pubkey ("" for epoch 0) */
  sendAckedRemoteDhPub: string;
  /** Active outgoing chain key (base64url 32 bytes) */
  sendChainKey: string;
  sendMsgNum: number;
  /** Whether we need to rotate localDh before our next send (DH ratchet step) */
  needsDhStep: boolean;
  /** Currently active incoming sender DH pubkey ("" for epoch 0) */
  recvSenderDhPub: string;
  /** Incoming acked local DH pubkey used to derive recvChainKey */
  recvAckedLocalDhPub: string;
  /** Active incoming chain key (base64url 32 bytes) */
  recvChainKey: string;
  recvMsgNum: number;
  /** Replay protection: highest seen msgNum or skipped key map */
  skippedKeys: SkippedKeyEntry[];
  /** Bounded set of consumed (dhPub|acked|msgNum) identifiers for replay defense */
  consumedIds: string[];
  updatedAt: number;
}

const MAX_SKIP_PER_CHAIN = 64;
const MAX_SKIPPED_TOTAL = 256;
const MAX_DH_HISTORY = 6;
const MAX_CONSUMED_IDS = 512;

async function kdfChain(
  chainKeyBytes: Uint8Array,
  label: string,
): Promise<{ nextChainKey: Uint8Array; messageKey: Uint8Array }> {
  const messageKey = await blake2b(
    utf8ToBytes(`veil-msg|${label}`),
    32,
    chainKeyBytes,
  );
  const nextChainKey = await blake2b(
    utf8ToBytes(`veil-next|${label}`),
    32,
    chainKeyBytes,
  );
  return { nextChainKey, messageKey };
}

async function deriveRootDirectionalChain(
  rootKey: Uint8Array,
  fromPeerId: string,
  toPeerId: string,
  domain: string,
): Promise<Uint8Array> {
  return blake2b(
    utf8ToBytes(`veil-chain|${domain}|${fromPeerId}->${toPeerId}`),
    32,
    rootKey,
  );
}

async function deriveDhTurnChain(
  baseRootKey: Uint8Array,
  dhShared: Uint8Array,
  senderPeerId: string,
  recipientPeerId: string,
  senderDhPub: string,
  ackedRemoteDhPub: string,
): Promise<Uint8Array> {
  const material = concatBytes(
    dhShared,
    utf8ToBytes(
      `|veil-dh-v1|${senderPeerId}->${recipientPeerId}|${senderDhPub}|${ackedRemoteDhPub}`,
    ),
  );
  return blake2b(material, 32, baseRootKey);
}

function envelopeAad(
  senderPeerId: string,
  recipientPeerId: string,
  dhPub: string,
  ackedRemoteDhPub: string,
  msgNum: number,
): Uint8Array {
  return utf8ToBytes(
    `veil-ratchet-v1|${senderPeerId}|${recipientPeerId}|${dhPub}|${ackedRemoteDhPub}|${msgNum}`,
  );
}

/**
 * Initialize a bidirectional, forward-secret session ratchet between two peers.
 * Both peers derive matching epoch-0 send/recv chains immediately from X25519
 * static-static agreement, then automatically advance via ephemeral X25519 DH
 * ratcheting on every conversational turn (post-compromise security).
 */
export async function initRatchetSession(
  local: IdentityKeyPair,
  remote: PublicIdentity,
): Promise<RatchetSession> {
  const s = await getSodium();
  const dhShared = s.crypto_scalarmult(
    base64UrlToBytes(local.dhSecretKey),
    base64UrlToBytes(remote.dhPublicKey),
  );
  const [firstId, secondId] =
    local.peerId < remote.peerId
      ? [local.peerId, remote.peerId]
      : [remote.peerId, local.peerId];

  const baseRootBytes = await blake2b(
    concatBytes(
      dhShared,
      utf8ToBytes(`|veil-root-v1|${firstId}|${secondId}`),
    ),
    32,
  );
  const sendChainBytes = await deriveRootDirectionalChain(
    baseRootBytes,
    local.peerId,
    remote.peerId,
    'epoch0',
  );
  const recvChainBytes = await deriveRootDirectionalChain(
    baseRootBytes,
    remote.peerId,
    local.peerId,
    'epoch0',
  );

  const initialDh = s.crypto_box_keypair();
  const localDh: StoredDhPair = {
    publicKey: bytesToBase64Url(initialDh.publicKey),
    secretKey: bytesToBase64Url(initialDh.privateKey),
  };

  return {
    localPeerId: local.peerId,
    remotePeerId: remote.peerId,
    remoteSignPublicKey: remote.signPublicKey,
    baseRootKey: bytesToBase64Url(baseRootBytes),
    localDh,
    localDhHistory: [localDh],
    sendAckedRemoteDhPub: '',
    sendChainKey: bytesToBase64Url(sendChainBytes),
    sendMsgNum: 0,
    needsDhStep: false,
    recvSenderDhPub: '',
    recvAckedLocalDhPub: '',
    recvChainKey: bytesToBase64Url(recvChainBytes),
    recvMsgNum: 0,
    skippedKeys: [],
    consumedIds: [],
    updatedAt: Date.now(),
  };
}

/**
 * Encrypt plaintext and ratchet the session state forward.
 * Returns both the encrypted wire envelope and the updated session state.
 */
export async function ratchetEncrypt(
  session: RatchetSession,
  plaintext: Uint8Array,
): Promise<{ envelope: RatchetEnvelope; session: RatchetSession }> {
  const s = await getSodium();
  const nextSession: RatchetSession = {
    ...session,
    localDhHistory: [...session.localDhHistory],
    skippedKeys: [...session.skippedKeys],
    consumedIds: [...session.consumedIds],
  };

  // Perform asymmetric X25519 DH ratchet step whenever we have received a new remote DH key.
  if (nextSession.needsDhStep && nextSession.recvSenderDhPub) {
    const newKp = s.crypto_box_keypair();
    const newLocalDh: StoredDhPair = {
      publicKey: bytesToBase64Url(newKp.publicKey),
      secretKey: bytesToBase64Url(newKp.privateKey),
    };
    const dhShared = s.crypto_scalarmult(
      newKp.privateKey,
      base64UrlToBytes(nextSession.recvSenderDhPub),
    );
    const nextChain = await deriveDhTurnChain(
      base64UrlToBytes(nextSession.baseRootKey),
      dhShared,
      nextSession.localPeerId,
      nextSession.remotePeerId,
      newLocalDh.publicKey,
      nextSession.recvSenderDhPub,
    );
    nextSession.localDh = newLocalDh;
    nextSession.localDhHistory.push(newLocalDh);
    if (nextSession.localDhHistory.length > MAX_DH_HISTORY) {
      nextSession.localDhHistory.shift();
    }
    nextSession.sendAckedRemoteDhPub = nextSession.recvSenderDhPub;
    nextSession.sendChainKey = bytesToBase64Url(nextChain);
    nextSession.sendMsgNum = 0;
    nextSession.needsDhStep = false;
  }

  const msgNum = nextSession.sendMsgNum;
  const dhPub = nextSession.localDh.publicKey;
  const ackedRemoteDhPub = nextSession.sendAckedRemoteDhPub;
  const { nextChainKey, messageKey } = await kdfChain(
    base64UrlToBytes(nextSession.sendChainKey),
    `${nextSession.localPeerId}|${dhPub}|${ackedRemoteDhPub}|${msgNum}`,
  );

  const aad = envelopeAad(
    nextSession.localPeerId,
    nextSession.remotePeerId,
    dhPub,
    ackedRemoteDhPub,
    msgNum,
  );
  const { nonce, ciphertext } = await encryptBytes(messageKey, plaintext, aad);

  // Immediately overwrite send chain key for per-message forward secrecy.
  nextSession.sendChainKey = bytesToBase64Url(nextChainKey);
  nextSession.sendMsgNum = msgNum + 1;
  nextSession.updatedAt = Date.now();

  return {
    envelope: {
      version: 1,
      senderPeerId: nextSession.localPeerId,
      recipientPeerId: nextSession.remotePeerId,
      dhPub,
      ackedRemoteDhPub,
      msgNum,
      nonce: bytesToBase64Url(nonce),
      ciphertext: bytesToBase64Url(ciphertext),
    },
    session: nextSession,
  };
}

/**
 * Decrypt an incoming envelope, handling DH ratchet steps, out-of-order messages,
 * AEAD authentication of headers, and replay rejection.
 */
export async function ratchetDecrypt(
  session: RatchetSession,
  envelope: RatchetEnvelope,
): Promise<{ plaintext: Uint8Array; session: RatchetSession }> {
  if (envelope.version !== 1) {
    throw new Error('Unsupported ratchet envelope version');
  }
  if (
    envelope.senderPeerId !== session.remotePeerId ||
    envelope.recipientPeerId !== session.localPeerId
  ) {
    throw new Error('Envelope peer mismatch');
  }

  const msgId = `${envelope.dhPub}|${envelope.ackedRemoteDhPub}|${envelope.msgNum}`;
  if (session.consumedIds.includes(msgId)) {
    throw new Error('Duplicate or replayed encrypted message rejected');
  }

  const aad = envelopeAad(
    envelope.senderPeerId,
    envelope.recipientPeerId,
    envelope.dhPub,
    envelope.ackedRemoteDhPub,
    envelope.msgNum,
  );
  const nonce = base64UrlToBytes(envelope.nonce);
  const ciphertext = base64UrlToBytes(envelope.ciphertext);

  const nextSession: RatchetSession = {
    ...session,
    localDhHistory: [...session.localDhHistory],
    skippedKeys: [...session.skippedKeys],
    consumedIds: [...session.consumedIds],
  };

  // 1. Check skipped message keys (out-of-order delivery)
  const skippedIdx = nextSession.skippedKeys.findIndex((e) => e.key === msgId);
  if (skippedIdx >= 0) {
    const entry = nextSession.skippedKeys[skippedIdx]!;
    const plaintext = await decryptBytes(
      base64UrlToBytes(entry.messageKey),
      nonce,
      ciphertext,
      aad,
    );
    nextSession.skippedKeys.splice(skippedIdx, 1);
    nextSession.consumedIds.push(msgId);
    if (nextSession.consumedIds.length > MAX_CONSUMED_IDS) {
      nextSession.consumedIds.shift();
    }
    nextSession.updatedAt = Date.now();
    return { plaintext, session: nextSession };
  }

  const s = await getSodium();

  // 2. Determine whether this envelope belongs to the current receive chain or a new DH chain.
  const isEpoch0 = envelope.ackedRemoteDhPub === '';
  let workingChainKey: Uint8Array;
  let workingMsgNum: number;
  let switchedChain = false;

  if (isEpoch0) {
    if (nextSession.recvAckedLocalDhPub === '') {
      workingChainKey = base64UrlToBytes(nextSession.recvChainKey);
      workingMsgNum = nextSession.recvMsgNum;
    } else {
      // Peer sent a concurrent epoch-0 message before seeing our DH key.
      workingChainKey = await deriveRootDirectionalChain(
        base64UrlToBytes(nextSession.baseRootKey),
        envelope.senderPeerId,
        envelope.recipientPeerId,
        'epoch0',
      );
      workingMsgNum = 0;
    }
  } else if (
    envelope.dhPub === nextSession.recvSenderDhPub &&
    envelope.ackedRemoteDhPub === nextSession.recvAckedLocalDhPub
  ) {
    workingChainKey = base64UrlToBytes(nextSession.recvChainKey);
    workingMsgNum = nextSession.recvMsgNum;
  } else {
    const matchingLocal = nextSession.localDhHistory.find(
      (p) => p.publicKey === envelope.ackedRemoteDhPub,
    );
    if (!matchingLocal) {
      throw new Error('Unknown ephemeral DH key reference in ratchet envelope');
    }
    const dhShared = s.crypto_scalarmult(
      base64UrlToBytes(matchingLocal.secretKey),
      base64UrlToBytes(envelope.dhPub),
    );
    workingChainKey = await deriveDhTurnChain(
      base64UrlToBytes(nextSession.baseRootKey),
      dhShared,
      envelope.senderPeerId,
      envelope.recipientPeerId,
      envelope.dhPub,
      envelope.ackedRemoteDhPub,
    );
    workingMsgNum = 0;
    switchedChain = true;
  }

  if (envelope.msgNum < workingMsgNum) {
    throw new Error('Message counter behind receive chain without skipped key');
  }
  const skipCount = envelope.msgNum - workingMsgNum;
  if (skipCount > MAX_SKIP_PER_CHAIN) {
    throw new Error('Too many skipped messages in ratchet chain');
  }

  const newlySkipped: SkippedKeyEntry[] = [];
  let targetMessageKey: Uint8Array | null = null;
  let cursorKey = workingChainKey;

  for (let i = workingMsgNum; i <= envelope.msgNum; i++) {
    const { nextChainKey, messageKey } = await kdfChain(
      cursorKey,
      `${envelope.senderPeerId}|${envelope.dhPub}|${envelope.ackedRemoteDhPub}|${i}`,
    );
    cursorKey = nextChainKey;
    if (i === envelope.msgNum) {
      targetMessageKey = messageKey;
    } else {
      newlySkipped.push({
        key: `${envelope.dhPub}|${envelope.ackedRemoteDhPub}|${i}`,
        messageKey: bytesToBase64Url(messageKey),
        createdAt: Date.now(),
      });
    }
  }

  if (!targetMessageKey) {
    throw new Error('Failed to derive message key');
  }

  // Authenticate & decrypt BEFORE mutating state (prevents spoofed DoS ratchet desync).
  const plaintext = await decryptBytes(targetMessageKey, nonce, ciphertext, aad);

  // Advance state only after Poly1305 verification succeeded!
  if (!isEpoch0 || nextSession.recvAckedLocalDhPub === '') {
    nextSession.recvChainKey = bytesToBase64Url(cursorKey);
    nextSession.recvMsgNum = envelope.msgNum + 1;
    if (switchedChain) {
      nextSession.recvSenderDhPub = envelope.dhPub;
      nextSession.recvAckedLocalDhPub = envelope.ackedRemoteDhPub;
      nextSession.needsDhStep = true;
    } else if (isEpoch0 && envelope.dhPub !== nextSession.recvSenderDhPub) {
      nextSession.recvSenderDhPub = envelope.dhPub;
      nextSession.needsDhStep = true;
    }
  } else {
    // Late concurrent epoch-0 message: keep newer DH recv chain active.
    nextSession.recvSenderDhPub = nextSession.recvSenderDhPub || envelope.dhPub;
  }

  if (newlySkipped.length > 0) {
    nextSession.skippedKeys.push(...newlySkipped);
    while (nextSession.skippedKeys.length > MAX_SKIPPED_TOTAL) {
      nextSession.skippedKeys.shift();
    }
  }

  nextSession.consumedIds.push(msgId);
  if (nextSession.consumedIds.length > MAX_CONSUMED_IDS) {
    nextSession.consumedIds.shift();
  }
  nextSession.updatedAt = Date.now();

  return { plaintext, session: nextSession };
}

export async function ratchetEncryptText(
  session: RatchetSession,
  text: string,
): Promise<{ envelope: RatchetEnvelope; session: RatchetSession }> {
  return ratchetEncrypt(session, utf8ToBytes(text));
}

export async function ratchetDecryptText(
  session: RatchetSession,
  envelope: RatchetEnvelope,
): Promise<{ text: string; session: RatchetSession }> {
  const res = await ratchetDecrypt(session, envelope);
  return { text: bytesToUtf8(res.plaintext), session: res.session };
}
