/** Petit MP4 fabriqué pour les tests (v0.637) : ftyp, données, index « moov » (durée et position des données). */
function box(type: string, ...parts: Uint8Array[]): Uint8Array {
  const len = 8 + parts.reduce((a, p) => a + p.byteLength, 0);
  const out = new Uint8Array(len);
  new DataView(out.buffer).setUint32(0, len);
  out.set(new TextEncoder().encode(type), 4);
  let p = 8;
  for (const x of parts) {
    out.set(x, p);
    p += x.byteLength;
  }
  return out;
}
const u32 = (...n: number[]) => {
  const b = new Uint8Array(n.length * 4);
  n.forEach((v, i) => new DataView(b.buffer).setUint32(i * 4, v));
  return b;
};

/** `moovFirst` : index devant (sinon derrière les données, comme beaucoup de téléphones). Durée en secondes. */
export function tinyMp4(seconds: number, moovFirst: boolean, payload = new Uint8Array(64).fill(7)): Uint8Array {
  const ftyp = box("ftyp", new TextEncoder().encode("isom"), u32(512), new TextEncoder().encode("isomiso2"));
  const mvhd = box("mvhd", u32(0, 0, 0, 1000, Math.round(seconds * 1000)), new Uint8Array(80));
  const moovOf = (offset: number) =>
    box("moov", mvhd, box("trak", box("mdia", box("minf", box("stbl", box("stco", u32(0, 1, offset)))))));
  const mdat = box("mdat", payload);
  const moovSize = moovOf(0).byteLength;
  const dataAt = moovFirst ? ftyp.byteLength + moovSize + 8 : ftyp.byteLength + 8;
  const order = moovFirst ? [ftyp, moovOf(dataAt), mdat] : [ftyp, mdat, moovOf(dataAt)];
  const out = new Uint8Array(order.reduce((a, b) => a + b.byteLength, 0));
  let p = 0;
  for (const b of order) {
    out.set(b, p);
    p += b.byteLength;
  }
  return out;
}

/** Position des données lue dans l'index (premier stco). */
export function firstChunkOffset(b: Uint8Array): number {
  const s = Buffer.from(b).indexOf("stco");
  return new DataView(b.buffer, b.byteOffset).getUint32(s + 4 + 8);
}
