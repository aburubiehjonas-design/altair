import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** C11-190 : clic droit ou bouton lâché hors de la page, l'objet restait collé au curseur ; paume posée, la signature partait vers elle. */
const lire = (f: string) => readFileSync(`src/${f}`, "utf8");

describe("gestes de glissement", () => {
  it.each([
    "app/(app)/planning/dnd.tsx",
    "app/(app)/planning/grille/frise-jour.tsx",
    "app/(app)/planning/grille/shift.tsx",
    "app/(app)/altair-pdf/editor-overlays.tsx",
    "app/(app)/equipe/[id]/sign-placement.tsx",
  ])("%s : seul le bouton principal saisit, et le geste finit dès qu'il est lâché", (f) => {
    const code = lire(f);
    expect(code).toMatch(/\w+\.button !== 0/);
    expect(code).toMatch(/!\w+\.buttons/);
  });
  it("la signature suit un seul doigt", () => {
    const code = lire("components/ui/signature-pad.tsx");
    expect(code.match(/doigt\.current !== e\.pointerId/g)).toHaveLength(3);
  });
  it("ce qui est enregistré vient du dernier mouvement, pas de l'écran en retard (C11-191)", () => {
    expect(lire("app/(app)/planning/dnd.tsx")).toContain("const to = decalage(d, ev.clientX);\n    if (to.s === 0");
    expect(lire("app/(app)/altair-pdf/editor-overlays.tsx")).toContain("if (s.to) onChange(s.to);");
    expect(lire("app/(app)/altair-pdf/editor-gestes.ts")).toContain("const fini = trace.current;");
    expect(lire("app/(app)/altair-pdf/editor-formes.tsx")).not.toMatch(/setStrokes\(\[\.\.\./);
  });
});
