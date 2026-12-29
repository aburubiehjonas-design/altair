/** Audit 360°, chantier 06, tour 101 : questions sur les accidents, le registre et le document unique (C06-264 à C06-266). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addAccident, cancelAccident } from "@/lib/services/administratif/administratif-registre-accidents";
import { saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { repondre } from "@/lib/services/steering/ialtair";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
const fr = (d: string) => d.split("-").reverse().join("/");
let A: Awaited<ReturnType<typeof makeTenant>>, companyId: string;
type Vue = Parameters<typeof repondre>[2];
const vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
  chercherPages: () => [],
} as unknown as Vue;
const ask = async (q: string) => (await repondre(A.ctx, q, vue)).blocs[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour101");
  const co = await createCompany(A.ctx, { legalName: "Questions SAS" });
  companyId = co.id;
  const establishmentId = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  const accident = (personName: string, occurredOn: string) =>
    addAccident(
      A.ctx,
      {
        establishmentId,
        personName,
        occurredOn,
        occurredTime: "10:30",
        place: "Cuisine",
        circumstances: "Couteau qui glisse",
        injury: "Coupure au doigt",
      },
      T,
    );
  await accident("Camille Fictive", addDays(T, -20));
  await accident("Sacha Fictif", addDays(T, -5));
  await cancelAccident(A.ctx, (await accident("Alix Fictif", addDays(T, -1))).id, "Saisi par erreur");
  const line = { establishmentId, performedOn: addDays(T, -30) };
  await addRegisterEntry(
    A.ctx,
    { ...line, kind: "controle", topic: "extincteurs", organism: "Contrôle Fictif", result: "reserves" },
    T,
  );
  await addRegisterEntry(A.ctx, { ...line, kind: "exercice_incendie", topic: "evacuation", participants: 7 }, T);
  const unitId = (await saveDuerpUnit(A.ctx, { establishmentId, name: "Cuisine" })).id;
  await saveDuerpRisk(A.ctx, { unitId, hazard: "chute", situation: "Sol mouillé", gravity: 4, probability: 4 });
  await saveDuerpRisk(A.ctx, { unitId, hazard: "chute", situation: "Escalier de la cave" });
});
afterAll(async () => {
  await pool.end();
});

describe("accidents (C06-264)", () => {
  it.each([
    "Combien d'accidents du travail en un an ?",
    "Quand a eu lieu le dernier accident ?",
    "Y a-t-il eu un accident récemment ?",
  ])("%s : un nombre et une date, sans la personne ni la blessure", async (q) => {
    const b = await ask(q);
    expect(b.titre).toBe("Accidents du travail notés");
    expect(b.texte).toContain(`Le dernier : ${fr(addDays(T, -5))}`);
    expect(b.texte).toContain("2 accidents bénins");
    expect(JSON.stringify(b)).not.toMatch(/Camille|Sacha|Alix|Coupure/);
  });

  it("un accident qui vient d'arriver garde ses consignes", async () => {
    for (const q of [
      "On a eu un accident",
      "Un salarié s'est coupé, que dois-je faire ?",
      "Mon cuisinier est en arrêt pour accident du travail",
      "Comment déclarer un accident du travail ?",
    ])
      expect((await ask(q)).titre).toMatch(/^Accident (?:au|du) travail$/);
  });
});

describe("registre et document unique (C06-265, C06-266)", () => {
  it("qui a fait le contrôle, combien de personnes à l'exercice", async () => {
    expect((await ask("Qui a fait le dernier contrôle des extincteurs ?")).texte).toContain("par Contrôle Fictif");
    expect((await ask("Combien de personnes à l'exercice d'évacuation ?")).texte).toContain("avec 7 personnes");
  });

  it("ce qui reste à reprendre", async () => {
    for (const q of [
      "Quelles réserves restent à lever ?",
      "Y a-t-il des contrôles non conformes ?",
      "Sommes-nous en règle pour la sécurité ?",
    ]) {
      const b = await ask(q);
      expect(b.titre).toBe("Contrôles de sécurité");
      expect(b.tableau!.lignes[0]!.join(" ")).toMatch(/réserves/i);
    }
  });

  it("les risques du document unique, comptés", async () => {
    for (const q of ["Combien de risques restent à évaluer ?", "Quels sont les risques élevés du DUERP ?"]) {
      const b = await ask(q);
      expect(b.titre).toBe("Document unique et prévention");
      expect(b.texte).toContain("2 risques au total : 1 élevé, 1 à évaluer.");
    }
    expect((await ask("Y a-t-il un risque de brûlure dans le document unique ?")).titre).toBe(
      "Document unique et prévention",
    );
  });

  it("un risque d'un autre genre ne lit pas le document unique ; un client blessé a ses consignes", async () => {
    for (const q of ["Y a-t-il un risque élevé de rupture de stock ?", "Risques élevés d'allergie"])
      expect((await ask(q)).titre).not.toBe("Document unique et prévention");
    expect((await ask("Un client a eu un accident dans la salle")).titre).toBe("Une personne blessée ou qui va mal");
  });

  it("« il y a le feu » reçoit les consignes, « le coup de feu » non (C06-267)", async () => {
    for (const q of [
      "Il y a le feu en cuisine",
      "Il y a le feu",
      "Y a le feu !",
      "Au feu !",
      "Ça brûle dans la cuisine",
    ])
      expect((await ask(q)).titre).toBe("Un feu en cuisine");
    // Un feu ordinaire : l'extincteur de la friteuse n'est pas le bon conseil (CA15-251).
    expect((await ask("Feu de poubelle")).titre).toBe("Un feu de poubelle");
    expect((await ask("À quelle heure est le coup de feu ?")).titre).not.toBe("Un feu en cuisine");
  });

  it("qui a fait le contrôle, dans deux restaurants : une colonne de plus", async () => {
    await createEstablishment(A.ctx, { companyId, name: "Annexe Fictive" });
    const { tableau } = await ask("Qui a fait le dernier contrôle des extincteurs ?");
    expect(tableau!.colonnes).toContain("Fait par");
    expect(tableau!.lignes.flat()).toContain("Contrôle Fictif");
  });
});
