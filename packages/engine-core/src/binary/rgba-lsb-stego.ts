// UTF-8. Lossless 2-LSB RGB Pixel Steganography Codec (Alpha = 255 preserved).
// Packet layout: `[8-byte magic][u32be payloadLength][u32be crc32(payload)][payload]`.
// Each byte is split into four 2-bit big-endian pairs (`bits 7..6, 5..4, 3..2, 1..0`)
// written sequentially into R, G, B channels (6 bits/pixel), keeping Alpha = 255 untouched
// so browser Canvas 2D PNG round-trips never premultiply RGB values!

import { crc32 } from './crc32';

export function embedRgba2LsbPayload(
  rgba: Uint8ClampedArray | Uint8Array,
  payload: Uint8Array,
  magic8: Uint8Array,
): { ok: boolean; bytesEmbedded: number } {
  if (magic8.length !== 8) {
    throw new RangeError(`Stego magic must be 8 bytes, got ${magic8.length}`);
  }
  const totalBytes = 16 + payload.length;
  const totalPixels = Math.floor(rgba.length / 4);
  const maxBytes = Math.floor((totalPixels * 6) / 8);
  if (totalBytes > maxBytes) {
    return { ok: false, bytesEmbedded: 0 };
  }

  const packet = new Uint8Array(totalBytes);
  packet.set(magic8, 0);
  const dv = new DataView(packet.buffer);
  dv.setUint32(8, payload.length, false);
  dv.setUint32(12, crc32(payload), false);
  packet.set(payload, 16);

  let channelIdx = 0;
  for (let i = 0; i < packet.length; i++) {
    const byte = packet[i]!;
    for (let shift = 6; shift >= 0; shift -= 2) {
      const twoBits = (byte >>> shift) & 0x03;
      const pixel = Math.floor(channelIdx / 3);
      const ch = channelIdx % 3;
      const idx = pixel * 4 + ch;
      rgba[idx] = (rgba[idx]! & 0xfc) | twoBits;
      rgba[pixel * 4 + 3] = 255;
      channelIdx++;
    }
  }
  return { ok: true, bytesEmbedded: totalBytes };
}

export function extractRgba2LsbPayload(
  rgba: Uint8ClampedArray | Uint8Array,
  magic8: Uint8Array,
): Uint8Array | undefined {
  if (magic8.length !== 8) return undefined;
  const totalPixels = Math.floor(rgba.length / 4);
  const maxBytes = Math.floor((totalPixels * 6) / 8);
  if (maxBytes < 17) return undefined;

  const readByte = (byteIndex: number): number => {
    let val = 0;
    const baseCh = byteIndex * 4;
    for (let k = 0; k < 4; k++) {
      const ci = baseCh + k;
      const idx = Math.floor(ci / 3) * 4 + (ci % 3);
      val = (val << 2) | (rgba[idx]! & 0x03);
    }
    return val;
  };

  for (let i = 0; i < 8; i++) {
    if (readByte(i) !== magic8[i]) return undefined;
  }

  const hdr = new Uint8Array(8);
  for (let i = 0; i < 8; i++) hdr[i] = readByte(8 + i);
  const dv = new DataView(hdr.buffer);
  const len = dv.getUint32(0, false);
  const expectedCrc = dv.getUint32(4, false);
  if (len <= 0 || 16 + len > maxBytes) return undefined;

  const payload = new Uint8Array(len);
  for (let i = 0; i < len; i++) payload[i] = readByte(16 + i);
  if (crc32(payload) !== expectedCrc) return undefined;
  return payload;
}
