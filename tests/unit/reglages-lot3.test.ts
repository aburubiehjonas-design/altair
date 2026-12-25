import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  JOURNAL_MODULES,
  changedFields,
  describeAction,
  entityLabel,
  journalSummary,
  moduleOfAction,
  nameFromData,
} from "@/lib/compliance/journal-labels";

// Réglages lot 3 (RG-15) : journal en français simple.
function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(f)) out.push(p);
  }
  return out;
}
const ACTIONS = [
  ...new Set(
    walk(path.join(process.cwd(), "src")).flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/action: ?"([a-z0-9_]+(?:\.[a-z0-9_]+)+)"/g)].map((m) => m[1]!),
    ),
  ),
];

describe("RG-15 : actions du journal en mots", () => {
  it("au moins 85 % des codes d'action du code source ont un libellé en français", () => {
    expect(ACTIONS.length).toBeGreaterThan(300);
    const known = ACTIONS.filter((a) => describeAction(a).known).length;
    expect(known / ACTIONS.length).toBeGreaterThan(0.85);
  });

  it("chaque code d'action du code source est rangé dans un module", () => {
    const loose = ACTIONS.filter((a) => moduleOfAction(a) === "autres");
    expect(loose).toEqual([]);
  });

  it("un début de code n'appartient qu'à un seul module", () => {
    const all = JOURNAL_MODULES.flatMap((m) => m.prefixes);
    expect(new Set(all).size).toBe(all.length);
  });

  it("exemples lisibles", () => {
    expect(describeAction("auth.login").label).toBe("Connexion");
    expect(describeAction("supplier.update").label).toBe("Fournisseur : modification");
    expect(describeAction("platform.catalog_supplier_create").label).toBe(
      "Administration ALTAIR : fournisseur de la base Achats, création",
    );
    // Codes passés en argument, invisibles au relevé ci-dessus (C06-048) : ils s'affichaient « Action technique ».
    for (const a of ["template_load", "unit_create", "unit_archive", "risk_create", "risk_archive", "publish"]) {
      expect(describeAction(`duerp.${a}`).label).toMatch(/^Document unique : /);
      expect(moduleOfAction(`duerp.${a}`)).not.toBe("autres");
    }
    expect(describeAction("inconnu.truc")).toEqual({ label: "Action technique", known: false });
    expect(describeAction("order_template.pause").label).toBe("Commande récurrente : mise en pause");
    expect(entityLabel("purchase_order")).toBe("Commande fournisseur");
    expect(entityLabel("zz_type")).toBe("zz_type");
  });

  it("résumé des changements : informations nommées, horodatages ignorés, données masquées jamais reprises", () => {
    expect(changedFields({ name: "A", updatedAt: 1, priceHt: "1" }, { name: "B", updatedAt: 2, priceHt: "1" })).toEqual(
      {
        names: ["nom"],
        more: 0,
      },
    );
    expect(changedFields(null, { name: "B" })).toEqual({ names: [], more: 0 });
    expect(journalSummary({ action: "supplier.update", before: { francoHt: "1" }, after: { francoHt: "2" } })).toBe(
      "Fournisseur : modification · Modifié : franco",
    );
    expect(nameFromData(null, { name: "[masqué · ab12cd34]", label: "Frigo 1" })).toBe("Frigo 1");
    expect(nameFromData({ firstName: "[masqué]" }, null)).toBeNull();
  });
});

describe("barre du bas Réglages : le bon onglet allumé", () => {
  it("Restaurants seulement sur les pages des restaurants", async () => {
    const { activeTab } = await import("@/components/shell/tab-bar");
    const tabs = ["/administration", "/administration/membres", "/profil", "/notifications/preferences"];
    expect(activeTab("/administration", tabs)).toBe("/administration");
    expect(activeTab("/administration/etablissements/x", tabs)).toBe("/administration");
    expect(activeTab("/administration/journal", tabs)).toBeNull();
    expect(activeTab("/administration/modules", tabs)).toBeNull();
    expect(activeTab("/administration/membres/x", tabs)).toBe("/administration/membres");
    expect(activeTab("/administration/membres", ["/administration", "/profil"])).toBeNull();
  });
});
