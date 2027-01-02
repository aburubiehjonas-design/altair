/** Appli Planning, tour 261 : un écran posé en cuisine ne quitte jamais l'appli, il doit se relire seul. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("Mon espace et le planning du responsable se relisent quand l'écran reste allumé, jamais sous les doigts", () => {
  for (const f of ["src/app/mon-planning/layout.tsx", "src/app/(app)/planning/layout.tsx"])
    expect(readFileSync(f, "utf8")).toMatch(/<FreshSpace [^>]*\ballume\b/);
  const code = readFileSync("src/components/team/my-space/fresh-space.tsx", "utf8");
  expect(code).toMatch(/Date\.now\(\) - vu\.current >= ALLUME_MS && Date\.now\(\) - geste\.current >= CALME_MS/);
  expect(code).toContain("clearInterval(veiller)");
});
