import { describe, expect, it } from "vitest";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import * as schema from "@/lib/db/schema";
import {
  NO_DELAY_NOTE,
  TEMPLATES,
  TEMPLATE_BANNER,
  TREATMENTS,
  privacyNoticeTemplate,
  processingRegisterTemplate,
} from "@/lib/privacy/templates";

const facts = {
  organization: "Bistrot Exemple (fictif)",
  establishments: ["Le Bistrot", "La Terrasse"],
  generatedOn: "2026-11-30",
};
const tables = new Set(
  Object.values(schema as Record<string, unknown>)
    .filter((v): v is PgTable => v instanceof PgTable)
    .map((t) => getTableConfig(t).name),
);

describe("modèles RGPD (v0.87)", () => {
  it("chaque modèle porte la mention « Modèle à valider par un professionnel » et le nom de l'organisation", () => {
    for (const t of TEMPLATES) {
      const text = t.build(facts);
      expect(text).toContain("Modèle à valider par un professionnel");
      expect(text.startsWith(`*** ${TEMPLATE_BANNER}`)).toBe(true);
      expect(text).toContain("Bistrot Exemple (fictif)");
      expect(text).toContain("Le Bistrot, La Terrasse");
      expect(text).toContain("[à compléter avec votre conseil]");
    }
  });
  it("aucun délai ni durée inventés (aucun « N jours / mois / ans »)", () => {
    const re = /\b\d+\s*(jours?|mois|ans?)\b/i;
    for (const text of [
      processingRegisterTemplate(facts),
      privacyNoticeTemplate(facts, "client"),
      privacyNoticeTemplate(facts, "salarie"),
      NO_DELAY_NOTE,
    ])
      expect(text).not.toMatch(re);
  });
  it("base légale et durée de conservation laissées à compléter", () => {
    const reg = processingRegisterTemplate(facts);
    expect(reg.match(/Base légale : \[à compléter avec votre conseil\]/g)).toHaveLength(TREATMENTS.length);
    expect(reg.match(/Durée de conservation : \[à compléter avec votre conseil\]/g)).toHaveLength(TREATMENTS.length);
    expect(reg).toContain("AES-256-GCM");
  });
  it("les catégories de données citées correspondent à des tables réelles du schéma", () => {
    for (const t of TREATMENTS) for (const name of t.tables) expect(tables.has(name), name).toBe(true);
  });
  it("mention clients : désabonnement ; mention salariés : sans marketing", () => {
    expect(privacyNoticeTemplate(facts, "client")).toContain("désabonnement");
    expect(privacyNoticeTemplate(facts, "salarie")).not.toContain("désabonnement");
    expect(privacyNoticeTemplate(facts, "salarie")).toContain("numéro de sécurité sociale (chiffré)");
  });
});
