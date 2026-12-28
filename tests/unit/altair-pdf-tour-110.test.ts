import { describe, expect, it } from "vitest";
import { tiltOf, wordLength } from "@/lib/pdf-engine/tilt";

const along = (degrees: number, n = 60) =>
  Array.from({ length: n }, (_, i) => {
    const a = (degrees * Math.PI) / 180;
    return { x: 100 + i * 6 * Math.cos(a), y: 300 - i * 6 * Math.sin(a) };
  });

// Chantier 20, tour 110 : reconnaître une page entièrement penchée, et elle seule.
describe("page penchée", () => {
  it("longueur des mots : ni les nombres ni le chinois ne comptent", () => {
    expect(wordLength("e tw ha w of l p p s he am es ".repeat(3))).toBeLessThan(2);
    expect(wordLength("12 4 8 15 16 23 42 ".repeat(5))).toBe(0);
    expect(wordLength("国 统 一 发 票 ".repeat(8))).toBe(0);
    expect(wordLength("Le plat du jour est servi avec un verre de vin ".repeat(4))).toBeGreaterThan(3);
  });
  it("mesure la pente ; droite, couchée ou sans accord : rien à redresser", () => {
    expect(tiltOf(along(27))).toBeCloseTo(27);
    expect(tiltOf(along(-40))).toBeCloseTo(-40);
    expect(tiltOf(along(0.5))).toBe(0);
    expect(tiltOf(along(90))).toBe(0);
    expect(tiltOf(Array.from({ length: 80 }, (_, i) => ({ x: (i * i * 37) % 101, y: (i * i * i * 61) % 97 })))).toBe(0);
    expect(tiltOf([])).toBe(0);
  });
});
