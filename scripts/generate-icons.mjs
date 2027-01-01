// Zero-dependency RGBA PNG & ICO icon generator for VeilComm PWA + Tauri v2.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function clamp(v, min = 0, max = 255) {
  return Math.max(min, Math.min(max, Math.round(v)));
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function renderIconRgba(size) {
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = x / (size - 1);
      const ny = y / (size - 1);
      const idx = (y * size + x) * 4;

      // Dark rounded-square backdrop
      const rx = Math.max(0, Math.abs(nx - 0.5) - 0.28);
      const ry = Math.max(0, Math.abs(ny - 0.5) - 0.28);
      const cornerDist = Math.hypot(rx, ry);
      if (cornerDist > 0.22) {
        pixels[idx + 3] = 0;
        continue;
      }

      // Base radial dark gradient
      let r = 10 + nx * 8;
      let g = 13 + ny * 10;
      let b = 22 + ny * 14;

      // Subtle violet-to-cyan glow
      const glow = Math.max(0, 1 - Math.hypot(nx - 0.5, ny - 0.5) * 1.9);
      r += glow * 34;
      g += glow * 16;
      b += glow * 64;

      // Shield ring outline
      const sx = Math.abs(nx - 0.5);
      const sy = ny - 0.14;
      const inShieldTop = sy >= 0 && sy <= 0.36;
      const maxWidth = inShieldTop
        ? 0.3
        : sy > 0.36 && sy <= 0.74
          ? 0.3 * (1 - ((sy - 0.36) / 0.38) ** 1.45)
          : -1;
      if (maxWidth > 0) {
        const edgeDist = Math.abs(sx - maxWidth);
        const topEdge = sy < 0.045 && sx <= 0.3;
        if (edgeDist < 0.04 || topEdge) {
          const t = (nx + ny) * 0.5;
          r = 139 * (1 - t) + 6 * t;
          g = 92 * (1 - t) + 182 * t;
          b = 246 * (1 - t) + 212 * t;
        }
      }

      // Crisp white "V" emblem
      const d1 = distToSegment(nx, ny, 0.35, 0.41, 0.5, 0.66);
      const d2 = distToSegment(nx, ny, 0.5, 0.66, 0.65, 0.41);
      if (Math.min(d1, d2) < 0.036) {
        r = 248;
        g = 250;
        b = 252;
      }

      // Cyan node dot above the V
      if (Math.hypot(nx - 0.5, ny - 0.35) < 0.048) {
        r = 34;
        g = 211;
        b = 238;
      }

      pixels[idx] = clamp(r);
      pixels[idx + 1] = clamp(g);
      pixels[idx + 2] = clamp(b);
      pixels[idx + 3] = cornerDist > 0.2 ? clamp(((0.22 - cornerDist) / 0.02) * 255) : 255;
    }
  }
  return pixels;
}

function makePng(size) {
  const rgba = renderIconRgba(size);
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeIcoFromPng(pngBuf, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(1, 4); // count
  const entry = Buffer.alloc(16);
  entry[0] = size >= 256 ? 0 : size;
  entry[1] = size >= 256 ? 0 : size;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(pngBuf.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, pngBuf]);
}

const webDir = path.resolve('apps/web/public/icons');
const tauriDir = path.resolve('src-tauri/icons');
fs.mkdirSync(webDir, { recursive: true });
fs.mkdirSync(tauriDir, { recursive: true });

fs.writeFileSync(path.join(webDir, 'icon-192.png'), makePng(192));
fs.writeFileSync(path.join(webDir, 'icon-512.png'), makePng(512));

const png32 = makePng(32);
const png128 = makePng(128);
const png256 = makePng(256);
fs.writeFileSync(path.join(tauriDir, '32x32.png'), png32);
fs.writeFileSync(path.join(tauriDir, '128x128.png'), png128);
fs.writeFileSync(path.join(tauriDir, '128x128@2x.png'), png256);
fs.writeFileSync(path.join(tauriDir, 'icon.png'), makePng(512));
fs.writeFileSync(path.join(tauriDir, 'icon.ico'), makeIcoFromPng(png256, 256));
console.log('Generated VeilComm PWA & Tauri PNG/ICO icons successfully.');
