/** Audit 360°, chantier 06, tours 129 à 131 : nouvelles d'une panne, formation corrigée, questions à IA.LTAIR. Données fictives. */
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  addSafetySession,
  alreadyTrained,
  updateSafetyTraining,
} from "@/lib/services/administratif/administratif-formations";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addIssueNote, addPrecision, issueNotes } from "@/lib/services/compliance/maintenance-suivi";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { createEmployee } from "@/lib/services/team/team";
import { repondre } from "@/lib/services/steering/ialtair";
import { addDaysIso } from "@/lib/reports/period";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false, guides: async () => HELP_GUIDES };
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, panne: string;
const textes = async () => (await issueNotes(A.ctx, [panne])).get(panne)!.map((n) => n.text);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tours129");
  const co = await createCompany(A.ctx, { legalName: "Tours SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  await addStarterEquipment(A.ctx, est, [{ name: "Four mixte", kind: "four", location: "" }]);
  const [four] = await listEquipment(A.ctx, [est]);
  panne = (await reportIssue(A.ctx, { equipmentId: four!.id, title: "Ne chauffe plus", severity: "genant" }, null)).id;
});
afterEach(() => {
  vi.useRealTimers();
});
afterAll(async () => {
  await pool.end();
});

it("C06-311 : un double appui n'écrit qu'une fois ; le même mot redit plus tard est une nouvelle", async () => {
  await addPrecision(A.ctx, panne, "Toujours en panne");
  await addPrecision(A.ctx, panne, "Toujours en panne");
  await addIssueNote(A.ctx, panne, "Toujours en panne");
  expect(await textes()).toHaveLength(1);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 7 * 86_400_000 });
  await addPrecision(A.ctx, panne, "Toujours en panne");
  expect(await textes()).toHaveLength(2);
  await addIssueNote(A.ctx, panne, "Toujours en panne");
  expect(await textes()).toHaveLength(3);
});

it("C06-312 : une formation corrigée vers une date déjà notée se voit en double", async () => {
  const T = todayParis();
  const { id: employee } = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: "Noa",
    birthName: "Fictif",
    lastName: "Fictif",
  });
  const session = (doneOn: string) =>
    addSafetySession(A.ctx, { establishmentId: est, employeeIds: [employee], category: "incendie", doneOn }, T);
  await session(addDaysIso(T, -30));
  const [autre] = await session(addDaysIso(T, -10));
  expect(await alreadyTrained(A.ctx, est, [autre!])).toEqual([]);
  const { establishmentId: lieu } = await updateSafetyTraining(
    A.ctx,
    autre!.id,
    { category: "incendie", doneOn: addDaysIso(T, -30) },
    T,
  );
  expect(lieu).toBe(est);
  expect(await alreadyTrained(A.ctx, lieu, [autre!])).toEqual(["Noa Fictif"]);
});

it.each([
  ["Prochaine échéance de sécurité", "Contrôles de sécurité"],
  ["Que dois-je faire pour la sécurité cette semaine ?", "Contrôles de sécurité"],
  ["Suis-je en règle pour la sécurité ?", "Contrôles de sécurité"],
  ["Combien d'exercices d'évacuation avons-nous faits cette année ?", "Exercice d'évacuation"],
  ["Faut-il une VMC en cuisine ?", "L'aération de la cuisine"],
  ["Amende si pas d'extincteur", "Des extincteurs présents et vérifiés"],
  ["On peut fermer la porte de secours à clé ?", "Fermer une porte de secours"],
  ["Que faire si un salarié ne rend pas sa tenue ?", "Du matériel non rendu"],
])("C06-313 à C06-316 : %s", async (q, attendu) => {
  const b = (await repondre(A.ctx, q, vue)).blocs[0]!;
  // Sans ligne au registre, les papiers de sécurité déposés peuvent répondre à sa place.
  expect([attendu, ...(attendu === "Contrôles de sécurité" ? ["Documents : sécurité"] : [])]).toContain(b.titre);
});
