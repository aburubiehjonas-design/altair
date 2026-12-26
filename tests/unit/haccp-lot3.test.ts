/**
 * Lot 3 HACCP (audit v0.610) : arbre de décision CCP et diagrammes (HX-06), alertes (HX-09), textes officiels (HX-13, HX-14).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  answerKey,
  buildDiagram,
  decideCcp,
  deduceFamilies,
  parseFamilyAnswers,
  PRODUCTION_FAMILIES,
  resolveFamilies,
  STEPS,
} from "@/lib/haccp/ccp";
import { alertDetail, listeCourte, lotKey, RECALL_STEPS, TIAC_STEPS } from "@/lib/haccp/alerts";
import { CORRECTIVE_SOURCES } from "@/lib/haccp/automation";
import { COOLING_RULE_SCOPE } from "@/lib/haccp/cooling";
import { HYGIENE_TRAINING_SOURCE } from "@/lib/haccp/personnel";
import { buildPms, type PmsInput } from "@/lib/haccp/pms";

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
  });

describe("HX-06 : arbre de décision CCP", () => {
  it("4 questions oui/non : BPH, PRPo ou CCP, avec une justification", () => {
    expect(decideCcp([false, true, true, true]).cls).toBe("BPH");
    expect(decideCcp([true, true, false, false]).cls).toBe("CCP");
    expect(decideCcp([true, false, false, false]).cls).toBe("BPH");
    expect(decideCcp([true, false, true, true]).cls).toBe("PRPo");
    expect(decideCcp([true, false, true, false])).toMatchObject({ cls: "CCP", why: expect.stringContaining("Q4 non") });
  });

  it("familles déduites des réglages ; choix du responsable prioritaire", () => {
    expect(deduceFamilies({ equipmentKinds: ["refrigerateur"], coolingMethods: 0 })).toEqual(["chaud_direct", "froid"]);
    expect(deduceFamilies({ equipmentKinds: ["cellule", "maintien_chaud", "congelateur"], coolingMethods: 0 })).toEqual(
      ["chaud_direct", "froid", "liaison_froide", "liaison_chaude", "decongele"],
    );
    expect(deduceFamilies({ equipmentKinds: [], coolingMethods: 1 })).toContain("liaison_froide");
    expect(resolveFamilies(["liaison_froide", "froid"], ["chaud_direct"])).toEqual({
      codes: ["froid", "liaison_froide"],
      deduced: false,
    });
    expect(resolveFamilies(null, ["chaud_direct"]).deduced).toBe(true);
  });

  it("chaque famille a un diagramme ordonné, au moins un CCP par défaut, des étapes connues", () => {
    for (const f of PRODUCTION_FAMILIES) {
      const d = buildDiagram(f.code, null)!;
      expect(d.confirmed).toBe(false);
      expect(d.steps[0]!.step).toBe("reception");
      expect(d.steps.at(-1)!.step).toBe("service");
      expect(d.steps.some((s) => s.cls === "CCP")).toBe(true);
      for (const s of f.steps) expect(STEPS[s.step]).toBeTruthy();
    }
    expect(buildDiagram("inconnue", null)).toBeNull();
  });

  it("réponses du formulaire (case cochée = oui) ; diagramme confirmé quand toutes les étapes sont répondues", () => {
    const checked = new Set(["refroidissement.0", "refroidissement.2"]);
    const a = parseFamilyAnswers("liaison_froide", (n) => checked.has(n));
    expect(Object.keys(a)).toHaveLength(8);
    expect(a[answerKey("liaison_froide", "refroidissement")]).toEqual([true, false, true, false]);
    const d = buildDiagram("liaison_froide", a)!;
    expect(d.confirmed).toBe(true);
    expect(d.steps.find((s) => s.step === "refroidissement")!.cls).toBe("CCP");
    expect(d.steps.find((s) => s.step === "cuisson")!.cls).toBe("BPH");
    expect(parseFamilyAnswers("inconnue", () => true)).toEqual({});
  });

  it("le PMS d'un établissement « liaison froide » contient le diagramme et un CCP justifié", () => {
    const input: PmsInput = {
      establishment: {
        name: "T",
        company: null,
        addressLine: null,
        postalCode: null,
        city: null,
        siret: null,
        apeCode: null,
      },
      activity: null,
      profile: null,
      equipment: [
        {
          name: "Cellule",
          kind: "cellule",
          location: null,
          tempTracked: true,
          tempMin: null,
          tempMax: "3",
          readingsPerDay: 1,
          serviceEveryMonths: null,
          servicePartner: null,
          sensor: false,
        },
      ],
      cleaning: [],
      checklists: [],
      coolingMethods: [],
      shelfLife: { recipes: [], items: [] },
      suppliers: [],
      pest: null,
      lab: null,
      records: [],
      corrective: { total: 0, open: 0 },
      today: "2026-12-19",
    };
    const plan = JSON.stringify(buildPms(input).sections.find((s) => s.id === "plan-haccp"));
    expect(plan).toContain("Refroidissement rapide → Conservation au froid");
    expect(plan).toMatch(/CCP : Étape conçue pour éliminer|CCP : Danger possible ici/);
    expect(plan).toContain("B : ");
    expect(plan).toContain("A : ");
  });
});

describe("HX-09 : alertes sanitaires", () => {
  it("sources d'écart ajoutées au registre et à la contrainte de base", () => {
    const codes = CORRECTIVE_SOURCES.map((s) => s.code as string);
    expect(codes).toEqual(expect.arrayContaining(["rappel_fournisseur", "tiac"]));
    const schemaTs = readFileSync("src/lib/db/schema/haccp.ts", "utf8");
    const ck = /haccp_corrective_actions_source_ck",\s*sql`\$\{t\.source\} IN \(([^)]*)\)/.exec(schemaTs)![1]!;
    for (const c of codes) expect(ck).toContain(`'${c}'`);
    const mig = readFileSync("drizzle/0267_haccp_methode_crises.sql", "utf8");
    expect(mig).toContain("'rappel_fournisseur', 'tiac'");
  });

  it("démarches officielles rappelées ; détail borné ; clé de lot stable", () => {
    expect(TIAC_STEPS.join(" ")).toMatch(/ARS/);
    expect(TIAC_STEPS.join(" ")).toMatch(/plats témoins/);
    expect(RECALL_STEPS.join(" ")).toMatch(/DDPP/);
    expect(lotKey(" Lot-ABC 123 ")).toBe(lotKey("lot-abc123"));
    const d = alertDetail(["x".repeat(2000)], RECALL_STEPS);
    expect(d.length).toBe(2000);
    // C01-072 : textes au plus long, les quatre étapes restent entières.
    const plein = alertDetail(["x".repeat(330), "x".repeat(270), "x".repeat(310)], TIAC_STEPS);
    expect(plein.endsWith(TIAC_STEPS.at(-1)!)).toBe(true);
  });

  it("C01-072 : une liste trop longue compte ce qu'elle ne montre pas, sans couper un n° de lot", () => {
    expect(listeCourte([])).toBe("");
    expect(listeCourte(["Riz (L-1)", "Bœuf (L-2)"])).toBe("Riz (L-1), Bœuf (L-2)");
    const noms = Array.from({ length: 40 }, (_, i) => `Plat ${i} (LOT-${i})`);
    const t = listeCourte(noms, 100);
    expect(t.length).toBeLessThanOrEqual(100);
    const [, reste] = /^(?:Plat \d+ \(LOT-\d+\)(?:, | ))+et (\d+) autres$/.exec(t)!;
    expect(t.match(/LOT-/g)!.length + Number(reste)).toBe(40);
    expect(listeCourte(["x".repeat(50), "y"], 20)).toBe("2 au total");
  });
});

describe("HX-13 / HX-14 : textes officiels", () => {
  it("aucune citation de l'arrêté abrogé du 5 octobre 2011 ; formation : arrêté du 12 février 2024", () => {
    for (const f of files("src")) expect(readFileSync(f, "utf8"), f).not.toMatch(/5 octobre 2011|05\/10\/2011/);
    expect(HYGIENE_TRAINING_SOURCE).toContain("arrêté du 12/02/2024");
    expect(HYGIENE_TRAINING_SOURCE).toContain("D233-12");
  });

  it("refroidissement 63 → 10 °C : obligation en collective, repère en commerciale", () => {
    expect(COOLING_RULE_SCOPE).toMatch(/obligatoire en restauration collective/);
    expect(COOLING_RULE_SCOPE).toMatch(/guide de bonnes pratiques/);
    for (const f of [
      "src/app/(app)/haccp/refroidissement/page.tsx",
      "src/app/(app)/haccp/temperatures-produit/page.tsx",
      "src/app/(app)/haccp/equipements/page.tsx",
      "src/lib/haccp/pms-dangers.ts",
    ]) {
      const t = readFileSync(f, "utf8");
      expect(t, f).toMatch(/COOLING_RULE_SCOPE|restauration collective/);
    }
  });
});
