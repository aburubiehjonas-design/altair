import { describe, expect, it } from "vitest";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import * as schema from "@/lib/db/schema";
import { NO_DELAY_NOTE, RESPONSE_DELAY_TEXT, bookingNotice, TEMPLATES, TEMPLATE_BANNER, TREATMENTS, privacyNoticeTemplate, processingRegisterTemplate } from "@/lib/privacy/templates";

const facts = { organization: "Bistrot Exemple (fictif)", establishments: ["Le Bistrot", "La Terrasse"], generatedOn: "2026-11-30" };
const tables = new Set(Object.values(schema as Record<string, unknown>).filter((v): v is PgTable => v instanceof PgTable).map((t) => getTableConfig(t).name));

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
  it("aucune durée inventée : seuls le délai de l'art. 12.3 du RGPD et les 31 jours appliqués par ALTAIR aux preuves de pointage", () => {
    const re = /\b\d+\s*(jours?|mois|ans?)\b/i;
    const strip = (t: string) => t.replaceAll(RESPONSE_DELAY_TEXT, "").replace(/effacée?s? automatiquement (par ALTAIR )?après 31 jours/g, "");
    for (const text of [processingRegisterTemplate(facts), privacyNoticeTemplate(facts, "client"), privacyNoticeTemplate(facts, "salarie")]) expect(strip(text)).not.toMatch(re);
    expect(NO_DELAY_NOTE).toMatch(/un mois.*deux mois.*art\. 12\.3/);
    expect(privacyNoticeTemplate(facts, "client")).toContain(RESPONSE_DELAY_TEXT);
  });
  it("REG-016 : pointage (signature, photo optionnelle, distance seule), allergies avec accord explicite", () => {
    const sal = privacyNoticeTemplate(facts, "salarie");
    expect(sal).toMatch(/signature au doigt.*31 jours/);
    expect(sal).toMatch(/photo .*seulement si l'option est activée/);
    expect(sal).toMatch(/jamais votre position ni un suivi/);
    expect(processingRegisterTemplate(facts)).toContain("Pointage des heures (borne et téléphone)");
    const cli = privacyNoticeTemplate(facts, "client");
    expect(cli).toMatch(/allergies \(donnée de santé : accord explicite du client, daté ; fiches antérieures signalées « accord à recueillir »/);
    expect(cli).toMatch(/retirer à tout moment et elles sont alors effacées/);
    expect(cli).not.toMatch(/Pointage/);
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
  it("REG-016 : notice du formulaire de réservation : restaurant responsable, allergies, délai d'un mois, CNIL", () => {
    const n = bookingNotice("Le Bistrot (fictif)", "1 rue Exemple, Paris").join("\n");
    expect(n).toMatch(/^Responsable du traitement : Le Bistrot \(fictif\), 1 rue Exemple/);
    expect(n).toMatch(/accord explicite/);
    expect(n).toContain(RESPONSE_DELAY_TEXT);
    expect(n).toContain("CNIL");
    expect(n.replace(RESPONSE_DELAY_TEXT, "")).not.toMatch(/\b\d+\s*(jours?|mois|ans?)\b/i);
  });
});
