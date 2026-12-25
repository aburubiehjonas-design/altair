import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { xhsWhen } from "@/components/xiaohongshu/shared";

const page = (p: string) => readFileSync(`src/app/(app)/${p}/page.tsx`, "utf8");

describe("Marketing, tour 35 : listes lisibles au téléphone (C04-212 à C04-215)", () => {
  it("Xiaohongshu : l'année n'est écrite que si ce n'est pas l'année en cours", () => {
    const now = new Date("2026-12-25T10:00:00Z");
    expect(xhsWhen(new Date("2026-12-22T17:30:00Z"), now)).toBe("Mardi 22 décembre à 18\u00a0h\u00a030");
    expect(xhsWhen(new Date("2027-01-05T17:30:00Z"), now)).toMatch(/janvier 2027 à/);
  });
  it("Mes fichiers : vignette à gauche au téléphone, carte entière au-delà", () => {
    expect(page("mes-fichiers")).toMatch(/grid h-32 w-24 shrink-0/);
  });
  it("Aujourd'hui : le nombre de couverts d'un groupe n'est plus coupé", () => {
    expect(page("marketing-aujourdhui")).toContain('{pluriel(g.pax, "couvert")}');
  });
});
