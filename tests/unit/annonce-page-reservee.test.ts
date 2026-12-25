import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Achats : explication d'une page réservée (C10-034)", () => {
  it("arrive avec la page, jamais après elle", () => {
    // Un Suspense sans rien à la place faisait descendre la page de 130 px au téléphone, une fois affichée.
    const src = readFileSync("src/components/purchasing/group-tabs.tsx", "utf8");
    expect(src).toContain("<ReservedNotice />");
    expect(src).not.toContain("<Suspense");
  });
});
