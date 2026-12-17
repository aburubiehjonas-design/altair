import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALTAIR_COPYRIGHT, ALTAIR_ORIGIN, ALTAIR_SINCE } from "@/components/brand/origin";

// Demande du porteur (09/12/2026) : ALTAIR, idée originale de Jonas depuis 2021 ; jamais « 2026 » dans les mentions de marque.
describe("origine de la marque ALTAIR", () => {
  it("date la marque de 2021", () => {
    expect(ALTAIR_SINCE).toBe(2021);
    expect(ALTAIR_COPYRIGHT).toBe("© 2021 ALTAIR");
    expect(ALTAIR_ORIGIN).toContain("Idée originale de Jonas, depuis 2021");
    expect(`${ALTAIR_COPYRIGHT} ${ALTAIR_ORIGIN}`).not.toContain("2026");
  });

  it.each(["src/components/site/footer.tsx", "src/app/inscription/shell.tsx", "src/components/legal/legal-page.tsx"])(
    "%s affiche le © 2021 et l'origine, sans année calculée",
    (file) => {
      const src = readFileSync(file, "utf8");
      expect(src).toContain("{ALTAIR_COPYRIGHT}");
      expect(src).toContain("ALTAIR_ORIGIN");
      expect(src).not.toMatch(/©\s*\{?\s*new Date\(\)\.getFullYear/);
    },
  );
});
