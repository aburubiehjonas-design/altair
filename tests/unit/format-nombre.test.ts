import { describe, expect, it } from "vitest";
import { formatFigure } from "@/components/finance/figure";
import { nombre } from "@/lib/format/nombre";
import type { Figure } from "@/lib/finance";

const fig = (value: string | null): Figure => ({ value, unit: "count" }) as unknown as Figure;
const plain = (s: string) => s.replace(/[\s\u202f\u00a0]/g, " ");

describe("affichage des nombres (tour 5 Marketing)", () => {
  it("garde les décimales d'une note ronde", () => {
    expect(formatFigure(fig("3.0"))).toBe("3,0");
    expect(formatFigure(fig("4.5"))).toBe("4,5");
    expect(formatFigure(fig("0.0"))).toBe("0,0");
  });
  it("une quantité au millième perd ses zéros inutiles (C19-223)", () => {
    expect(plain(formatFigure(fig("1008.000")))).toBe("1 008");
    expect(formatFigure(fig("1.250"))).toBe("1,25");
    expect(formatFigure(fig("0.125"))).toBe("0,125");
    expect(formatFigure(fig("53.80"))).toBe("53,80");
  });
  it("met l'espace des milliers", () => {
    expect(plain(formatFigure(fig("13205")))).toBe("13 205");
    expect(plain(nombre(30004))).toBe("30 004");
    expect(nombre(278)).toBe("278");
  });
  it("une donnée absente reste un tiret", () => {
    expect(formatFigure(fig(null))).toBe("—");
  });
});
