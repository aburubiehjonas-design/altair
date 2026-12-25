import { describe, expect, it } from "vitest";
import { unreadableTiff } from "@/lib/pdf-engine/tiff-header";

/** En-tête TIFF d'une page, dans l'ordre d'octets voulu. */
function header(tags: [number, number][], little = true): Uint8Array {
  const v = new DataView(new ArrayBuffer(14 + tags.length * 12));
  v.setUint16(0, little ? 0x4949 : 0x4d4d);
  v.setUint16(2, 42, little);
  v.setUint32(4, 8, little);
  v.setUint16(8, tags.length, little);
  tags.forEach(([tag, value], i) => {
    v.setUint16(10 + i * 12, tag, little);
    v.setUint16(12 + i * 12, 3, little);
    v.setUint32(14 + i * 12, 1, little);
    v.setUint16(18 + i * 12, value, little);
  });
  return new Uint8Array(v.buffer);
}

describe("AltairPDF : TIFF que le lecteur rendrait noir ou refuserait", () => {
  it.each([true, false])("transparence et gris 16 bits reconnus (petit-boutiste : %s)", (little) => {
    expect(
      unreadableTiff(
        header(
          [
            [277, 4],
            [338, 2],
          ],
          little,
        ),
      ),
    ).toBe("transparente");
    expect(
      unreadableTiff(
        header(
          [
            [258, 16],
            [277, 1],
          ],
          little,
        ),
      ),
    ).toBe("gris 16 bits");
  });
  it("TIFF ordinaires, en-tête coupé ou en boucle : rien à dire", () => {
    expect(
      unreadableTiff(
        header([
          [258, 8],
          [277, 3],
        ]),
      ),
    ).toBeNull();
    expect(unreadableTiff(header([[258, 1]]))).toBeNull();
    expect(
      unreadableTiff(
        header([
          [277, 4],
          [338, 0],
        ]),
      ),
    ).toBeNull();
    expect(unreadableTiff(header([[258, 8]]).slice(0, 20))).toBeNull();
    const loop = header([[258, 8]]);
    new DataView(loop.buffer).setUint32(loop.length - 4, 8, true);
    expect(unreadableTiff(loop)).toBeNull();
  });
});
