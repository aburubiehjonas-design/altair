import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  MODULES,
  MODULE_STATUSES,
  MODULE_STATUS_HELP,
  MODULE_STATUS_LABEL,
  isModuleStarted,
  visibleModules,
} from "@/lib/modules/registry";
import { CONNECTORS, CONNECTOR_FAMILIES, VERIFICATION_LABEL } from "@/lib/integrations/registry";

const APP = path.resolve("src/app");
const isGroup = (d: string) => /^\(.+\)$/.test(d);
const isDynamic = (d: string) => /^\[.+\]$/.test(d);
const subdirs = (dir: string) => readdirSync(dir).filter((d) => statSync(path.join(dir, d)).isDirectory());

/** Vrai si une page Next.js (page.tsx) répond à ce chemin : groupes « (x) » transparents, segments dynamiques « [x] » acceptés. */
function hasPage(dir: string, segments: string[]): boolean {
  if (!segments.length) {
    if (existsSync(path.join(dir, "page.tsx"))) return true;
    return subdirs(dir)
      .filter(isGroup)
      .some((g) => hasPage(path.join(dir, g), []));
  }
  const [seg, ...rest] = segments as [string, ...string[]];
  for (const d of subdirs(dir)) {
    if (isGroup(d) && hasPage(path.join(dir, d), segments)) return true;
    if ((d === seg || isDynamic(d)) && hasPage(path.join(dir, d), rest)) return true;
  }
  return false;
}
const segmentsOf = (href: string) => href.split(/[?#]/)[0]!.split("/").filter(Boolean);

describe("registre des modules", () => {
  it("le résolveur de pages reconnaît une page existante et refuse une page absente", () => {
    expect(hasPage(APP, segmentsOf("/finance/budget"))).toBe(true);
    expect(hasPage(APP, segmentsOf("/modules/studio"))).toBe(true);
    expect(hasPage(APP, segmentsOf("/page-qui-n-existe-pas"))).toBe(false);
  });

  it("slugs uniques et champs obligatoires renseignés", () => {
    expect(new Set(MODULES.map((m) => m.slug)).size).toBe(MODULES.length);
    for (const m of MODULES) {
      expect(m.slug, m.slug).toMatch(/^[a-z0-9-]+$/);
      expect(m.label.trim(), m.slug).not.toBe("");
      expect(m.summary.trim(), m.slug).not.toBe("");
      expect(m.phase, m.slug).toBeGreaterThanOrEqual(0);
      expect(m.specSection, m.slug).toBeGreaterThan(0);
    }
  });

  it("chaque module a l'un des 7 statuts du cahier des charges, avec libellé et explication", () => {
    expect(MODULE_STATUSES).toHaveLength(7);
    expect(Object.values(MODULE_STATUS_LABEL)).toEqual([
      "Non développée",
      "En développement",
      "Développée",
      "En attente d'accès API",
      "En attente de validation réglementaire",
      "Testée",
      "Opérationnelle en production",
    ]);
    for (const s of MODULE_STATUSES) expect(MODULE_STATUS_HELP[s].length).toBeGreaterThan(10);
    for (const m of MODULES) expect(MODULE_STATUSES, m.slug).toContain(m.status);
  });

  it("chaque lien mène à une vraie page : écran du module, ou /modules/[slug] pour un module non développé", () => {
    for (const m of MODULES) {
      expect(m.href, m.slug).toMatch(/^\//);
      if (!isModuleStarted(m))
        expect(m.href, `${m.slug} non développé : page d'information seulement`).toBe(`/modules/${m.slug}`);
      else expect(m.href.startsWith("/modules/"), `${m.slug} commencé : il doit mener à son écran`).toBe(false);
      expect(hasPage(APP, segmentsOf(m.href)), `${m.slug} → ${m.href} : aucune page.tsx`).toBe(true);
    }
    expect(hasPage(APP, ["modules"]), "page /modules (état des modules)").toBe(true);
  });
});

describe("registre des intégrations", () => {
  it("fournisseurs uniques, famille et niveau de vérification connus", () => {
    expect(new Set(CONNECTORS.map((c) => c.provider)).size).toBe(CONNECTORS.length);
    const families = new Set<string>(CONNECTOR_FAMILIES.map((f) => f.code));
    for (const c of CONNECTORS) {
      expect(families.has(c.family), c.provider).toBe(true);
      expect(Object.keys(VERIFICATION_LABEL), c.provider).toContain(c.verification);
    }
  });

  it("chaque intégration indique sa source et une date de vérification valide, jamais dans le futur", () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const c of CONNECTORS) {
      expect(c.source?.trim().length ?? 0, `${c.provider} : source`).toBeGreaterThan(5);
      expect(c.officialApi.trim(), `${c.provider} : API officielle`).not.toBe("");
      expect(c.verificationNote.trim(), `${c.provider} : note de vérification`).not.toBe("");
      expect(c.checkedOn, `${c.provider} : date de vérification`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const d = new Date(`${c.checkedOn}T00:00:00Z`);
      expect(Number.isNaN(d.getTime()), c.provider).toBe(false);
      expect(d.toISOString().slice(0, 10), `${c.provider} : date réelle`).toBe(c.checkedOn);
      expect(c.checkedOn <= today, `${c.provider} : date dans le futur`).toBe(true);
    }
  });

  it("une intégration « vérifiée » a été vérifiée par un appel réel daté, et un lien de secours mène à une vraie page", () => {
    for (const c of CONNECTORS) {
      if (c.verification === "verified") expect(c.verificationNote, c.provider).toMatch(/\d{2}\/\d{2}\/\d{4}/);
      if (c.fallbackHref)
        expect(hasPage(APP, segmentsOf(c.fallbackHref)), `${c.provider} → ${c.fallbackHref}`).toBe(true);
      if (c.docsUrl) expect(c.docsUrl, c.provider).toMatch(/^https:\/\//);
    }
  });
});

describe("Menu", () => {
  it("« Intelligence » et « Tâches » retirées du menu (v0.152), mais toujours connues pour les pages et les retours ; « Marketing » revenue en « Newsletter » (v0.447)", () => {
    const shown = visibleModules().map((m) => m.slug);
    for (const slug of ["intelligence", "taches"]) expect(shown).not.toContain(slug);
    expect(shown).toContain("marketing");
    expect(MODULES.find((m) => m.slug === "marketing")!.label).toBe("Newsletter");
    expect(MODULES.map((m) => m.slug)).toEqual(expect.arrayContaining(["intelligence", "taches", "marketing"]));
    // + « Configuration guidée », retirée du site le 05/12/2026.
    expect(shown.length).toBe(MODULES.length - 3);
    // Les autres modules de Croissance restent dans le menu.
    for (const slug of ["studio", "reseaux-sociaux", "instagram", "facebook", "reputation", "referencement"])
      expect(shown).toContain(slug);
  });
});
