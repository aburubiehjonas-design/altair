import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { memeLigne, memesHeures, type Emargement } from "@/app/(app)/pointeuse/emargement/emargement-etat";
import { draftMinutes, initialDraft } from "@/app/(app)/pointeuse/emargement/emargement-commun";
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

  it("« Tout sélectionner » refait la case, pas les heures réelles (C10-183)", () => {
    const cochee = vue({ checked: new Set(["a"]) });
    expect(memeLigne(vue(), cochee)).toBe(false);
    expect(memesHeures(vue(), cochee)).toBe(true);
    expect(memesHeures(vue(), vue({ doubled: new Set(["a"]) } as Partial<Emargement>))).toBe(false);
    expect(memesHeures(vue(), vue({ drafts: { a: { mode: "hours" } } } as unknown as Partial<Emargement>))).toBe(false);
  });

  it("les heures d'une ligne sont lues une fois, et relues dès qu'elle change", () => {
    const ligne = {
      key: "a",
      planned: { start: "10:00", end: "15:00", breakMinutes: 30 },
      clocked: {},
      meals: 0,
    } as unknown as EmargementRow;
    const d = initialDraft(ligne);
    expect(initialDraft(ligne)).toBe(d);
    expect(initialDraft({ ...ligne })).not.toBe(d);
    expect(draftMinutes(d)).toBeNull();
    expect(draftMinutes({ ...d, mode: "hours" })).toBe(270);
    expect(draftMinutes({ ...d, mode: "hours", end: "16:00" })).toBe(330);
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
