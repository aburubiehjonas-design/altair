/** Audit 360°, chantier 06, tours 132 à 134 : rappel d'un passage déjà passé, questions à IA.LTAIR. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { maintenanceTodos } from "@/lib/services/administratif/administratif-entretien";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addIssueNote } from "@/lib/services/compliance/maintenance-suivi";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre } from "@/lib/services/steering/ialtair";
import { addDaysIso } from "@/lib/reports/period";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false, guides: async () => HELP_GUIDES };
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tours132");
  const co = await createCompany(A.ctx, { legalName: "Tours SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-317 : un passage déjà passé n'est plus annoncé comme attendu", async () => {
  await addStarterEquipment(A.ctx, est, [{ name: "Four mixte", kind: "four", location: "" }]);
  const [four] = await listEquipment(A.ctx, [est]);
  const { id } = await reportIssue(
    A.ctx,
    { equipmentId: four!.id, title: "Ne chauffe plus", severity: "bloquant" },
    null,
  );
  const T = todayParis();
  await addIssueNote(A.ctx, id, "", undefined, T);
  const detail = async (today: string) =>
    (await maintenanceTodos(A.ctx, { id: est, name: "Bistrot Fictif" }, { multi: false, today })).find((t) =>
      t.title.startsWith("Panne bloquante"),
    )!.detail;
  expect(await detail(T)).toContain("dépanneur attendu");
  const apres = await detail(addDaysIso(T, 3));
  expect(apres).not.toContain("attendu");
  expect(apres).toContain("rien de noté depuis");
});

it.each([
  ["C'est quand la prochaine visite de la commission ?", "Visite de la commission de sécurité"],
  ["Avis défavorable de la commission, que faire ?", "Un avis défavorable de la commission de sécurité"],
  ["Port de charge maximum", "Porter des charges"],
  ["Salarié seul en cuisine le soir", "Une personne seule au travail"],
  ["Document unique, dernière mise à jour ?", "Document unique et prévention"],
  ["Documents uniques, dernière mise à jour", "Document unique et prévention"],
  ["Qui est seul en cuisine demain ?", "Qui travaille"],
  ["Numéro médecin du travail", "Joindre le médecin du travail"],
])("C06-318 à C06-322 : %s", async (q, attendu) => {
  expect((await repondre(A.ctx, q, vue)).blocs[0]!.titre).toBe(attendu);
});
