/** A PNG header with the given square size: enough for the image type/size sniffer. */
export function pngOf(px: number): Uint8Array {
  const b = new Uint8Array(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, px);
  new DataView(b.buffer).setUint32(20, px);
  return b;
}
