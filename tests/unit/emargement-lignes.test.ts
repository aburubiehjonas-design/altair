import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { memeLigne, type Emargement } from "@/app/(app)/pointeuse/emargement/emargement-etat";
import type { EmargementRow } from "@/lib/services/team/emargement";

vi.mock("@/app/(app)/pointeuse/actions", () => ({}));

/** Audit 360°, chantier 10, tour 202 : une ligne d'émargement n'est refaite que si ce qu'elle montre a changé. */
const r = { key: "a" } as EmargementRow;
const onOpen = () => {};
const vue = (part: Partial<Emargement> = {}, ligne = r) => ({
  r: ligne,
  onOpen,
  e: { canValidate: true, drafts: {}, checked: new Set(), doubled: new Set(), ...part } as Emargement,
});

describe("lignes d'émargement", () => {
  it("le geste fait sur une autre ligne ne refait pas celle-ci", () => {
    const autre = { drafts: { b: { mode: "noshow" } }, checked: new Set(["b"]), doubled: new Set(["b"]) };
    expect(memeLigne(vue(), vue(autre as unknown as Partial<Emargement>))).toBe(true);
  });

  it("ses heures, sa coche, son chevauchement, ses pointages et le droit de valider la refont", () => {
    const change = [
      vue({ drafts: { a: { mode: "noshow" } } } as unknown as Partial<Emargement>),
      vue({ checked: new Set(["a"]) }),
      vue({ doubled: new Set(["a"]) } as Partial<Emargement>),
      vue({ canValidate: false }),
      vue({}, { key: "a" } as EmargementRow),
    ];
    for (const c of change) expect(memeLigne(vue(), c)).toBe(false);
  });

  it("les cellules ne lisent rien d'autre de l'état commun", () => {
    const src = readFileSync("src/app/(app)/pointeuse/emargement/emargement-cellules.tsx", "utf8");
    const lus = [
      ...[...src.matchAll(/\be\.(\w+)/g)].map((m) => m[1]!),
      ...[...src.matchAll(/const \{([^}]+)\} = e;/g)].flatMap((m) => m[1]!.split(",").map((x) => x.trim())),
    ];
    const permis = ["doubled", "checked", "toggle", "set", "draftOf", "editable"];
    expect([...new Set(lus)].filter((x) => !permis.includes(x))).toEqual([]);
  });
});
