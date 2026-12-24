import { describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import { collectStream, zipStream, zip64Tail, type ZipEntry } from "@/lib/files/zip";

/** C07-033 : au-delà de 65 535 fichiers ou de 4 Go, l'archive passe au format ZIP64 au lieu d'être illisible. */
function* many(n: number): Generator<ZipEntry> {
  for (let i = 0; i < n; i++) yield { name: `f/${i}.txt`, bytes: new Uint8Array([i & 255]) };
}

/** Ligne de la table des fichiers avec sa position sur 32 bits, comme fflate l'écrit. */
function record(name: string, offset: number) {
  const b = new Uint8Array(46 + name.length);
  const v = new DataView(b.buffer);
  v.setUint32(0, 0x02014b50, true);
  v.setUint16(28, name.length, true);
  v.setUint32(42, offset % 0x1_0000_0000, true);
  b.set(new TextEncoder().encode(name), 46);
  return b;
}

describe("grandes archives ZIP", () => {
  it("plus de 65 535 fichiers : tous relus", async () => {
    const files = unzipSync(await collectStream(zipStream(many(65_600))));
    expect(Object.keys(files).length).toBe(65_600);
    expect(files["f/65599.txt"]![0]).toBe(65_599 & 255);
  }, 60_000);

  it("position au-delà de 4 Go : écrite sur 64 bits", () => {
    const offsets = [0, 3_000_000_000, 5_000_000_000, 9_000_000_000];
    const parts = offsets.map((o, i) => record(`${i}.jpg`, o));
    const tail = new Uint8Array(parts.reduce((n, p) => n + p.length, 0) + 22);
    let at = 0;
    for (const p of parts) {
      tail.set(p, at);
      at += p.length;
    }
    const out = zip64Tail(tail, 9_500_000_000);
    const v = new DataView(out.buffer);
    const read: number[] = [];
    for (let o = 0; v.getUint32(o, true) === 0x02014b50;) {
      const name = v.getUint16(o + 28, true),
        extra = v.getUint16(o + 30, true),
        low = v.getUint32(o + 42, true);
      read.push(low === 0xffff_ffff ? Number(v.getBigUint64(o + 46 + name + 4, true)) : low);
      o += 46 + name + extra;
    }
    expect(read).toEqual(offsets);
    expect(v.getUint32(out.length - 42, true)).toBe(0x07064b50);
  });

  it("petite archive : inchangée", () => {
    const tail = new Uint8Array([...record("a.txt", 0), ...new Uint8Array(22)]);
    expect(zip64Tail(tail, 10)).toBe(tail);
  });
});
