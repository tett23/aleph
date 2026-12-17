// The name of an ICC profile, from its desc tag (docs/adr/0243): textDescriptionType of
// ICC v2, or multiLocalizedUnicodeType of v4 (ICC.1:2022 10.15).

const ascii = (b: Uint8Array, at: number, len: number) => String.fromCharCode(...b.subarray(at, at + len));

export const profileName = (b: Uint8Array): string | null => {
  if (b.length < 132) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const count = v.getUint32(128);
  for (let i = 0; i < count && 132 + i * 12 + 12 <= b.length; i++) {
    const at = 132 + i * 12;
    if (ascii(b, at, 4) !== "desc") continue;
    const offset = v.getUint32(at + 4);
    const size = v.getUint32(at + 8);
    if (offset + size > b.length || size < 12) return null;
    const type = ascii(b, offset, 4);
    if (type === "desc") {
      const len = v.getUint32(offset + 8);
      if (offset + 12 + len > b.length) return null;
      return ascii(b, offset + 12, len).replace(/\0+$/, "") || null;
    }
    if (type === "mluc" && size >= 28) {
      const len = v.getUint32(offset + 20);
      const start = offset + v.getUint32(offset + 24);
      if (start + len > b.length) return null;
      const units = Array.from({ length: len / 2 }, (_, k) => v.getUint16(start + k * 2));
      return String.fromCharCode(...units) || null;
    }
    return null;
  }
  return null;
};
