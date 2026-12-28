/** Audit 360°, chantier 06, tours 138 à 140 : espace salarié hors périmètre, liens et réponses d'IA.LTAIR. Données fictives. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AccessContext, Role } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { updateMember } from "@/lib/services/account/members";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { requireEstablishment, requireOwnEstablishment } from "@/lib/services/core/scope";
import { repondre } from "@/lib/services/steering/ialtair";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { myHourBank } from "@/lib/services/team/hour-bank";
import { myClockDays } from "@/lib/services/team/my-clock-days";
import { myCounters, myMonthHours } from "@/lib/services/team/my-counters";
import { tellMissingOut } from "@/lib/services/team/tell-missing-out";
import { createEmployee } from "@/lib/services/team/team";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false, guides: async () => HELP_GUIDES };
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let salarie: AccessContext;
let chezLui: string;
let salarieId: string;
const bloc = async (q: string, role: Role = "owner") => (await repondre({ ...A.ctx, role }, q, vue)).blocs[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tours138");
  B = await makeTenant("Voisin138");
  const co = await createCompany(A.ctx, { legalName: "Tours SAS" });
  chezLui = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  const autre = (await createEstablishment(A.ctx, { companyId: co.id, name: "Café Fictif" })).id;
  salarieId = (
    await createEmployee(A.ctx, {
      establishmentId: chezLui,
      team: "Salle",
      firstName: "Camille",
      birthName: "Exemple",
      email: "camille.138@test.local",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  await grantEmployeeAccess(A.ctx, salarieId, undefined, ["planning"], "bistrot75-fictif");
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, salarieId));
  const [m] = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, e!.userId!));
  // La direction change ses restaurants dans Membres : le sien n'est plus coché.
  await updateMember(A.ctx, m!.id, { role: "staff", allEstablishments: false, establishmentIds: [autre] });
  salarie = (await loadAccessContext(e!.userId!, A.org.id))!;
});
afterAll(async () => {
  await pool.end();
});

describe("C06-332 : un compte sans accès au restaurant de sa fiche garde son espace", () => {
  it("lit ses compteurs, ses heures et ses pointages", async () => {
    expect(salarie.establishmentIds).not.toContain(chezLui);
    const today = todayParis(),
      mois = today.slice(0, 7);
    expect((await myCounters(salarie, { today }))?.month).toBeTruthy();
    expect(await myMonthHours(salarie, mois)).toBeTruthy();
    expect(await myClockDays(salarie, mois)).toEqual([]);
    expect(await myHourBank(salarie, { id: salarieId, establishmentId: chezLui }, today)).toBeNull();
    // Refus normal (rien à compléter), et non « Accès refusé à cet établissement ».
    await expect(tellMissingOut(salarie, { establishmentId: chezLui, day: today, time: "18:00" })).rejects.toThrow(
      /arrivée|départ|pointage/i,
    );
  });
  it("n'ouvre rien d'autre : ni ce restaurant en gestion, ni un restaurant d'un autre client", async () => {
    await expect(requireEstablishment(salarie, chezLui)).rejects.toThrow(/Accès refusé/);
    const co = await createCompany(B.ctx, { legalName: "Voisin SAS" });
    const est = (await createEstablishment(B.ctx, { companyId: co.id, name: "Chez le voisin" })).id;
    await expect(requireOwnEstablishment(salarie, { establishmentId: est })).rejects.toThrow(/Accès refusé/);
  });
});

it("C06-333 : le bouton « Affichage » suit le droit d'ouvrir la page", async () => {
  const q = "Où est le point de rassemblement ?";
  const vers = async (role: Role) => ((await bloc(q, role)).liens ?? []).map((l) => l.href);
  expect(await vers("owner")).toContain("/administratif/affichage");
  expect(await vers("rh")).toContain("/administratif/affichage");
  for (const role of ["staff", "cuisine", "purchasing"] as const)
    expect(await vers(role), role).not.toContain("/administratif/affichage");
});

it.each([
  ["Un mineur peut-il utiliser le four ?", "Un jeune de moins de 18 ans en cuisine"],
  ["Un stagiaire de 15 ans peut-il utiliser la trancheuse ?", "Un mineur et une machine dangereuse"],
  ["Vol dans la caisse, que faire ?", "Un vol au restaurant"],
  ["J'ai été cambriolé cette nuit", "Un vol au restaurant"],
  ["Qui paie le lavage des tenues de travail ?", "La tenue de travail"],
  ["Mon assurance refuse car la hotte n'est pas nettoyée", "L'assurance et la hotte"],
  ["Qui peut remplir le registre de sécurité ?", "Qui remplit le registre de sécurité"],
  ["Grand froid en terrasse", "Travailler dans le froid"],
  ["Stockage des bouteilles de gaz", "Ranger les bouteilles de gaz"],
  ["Alarme intrusion", "Une alarme contre le vol"],
  ["Quel est mon taux d'accident du travail ?", "Le taux d'accidents du travail"],
  ["Qui est inapte ?", "Qui est inapte"],
  ["Le rideau électrique est bloqué", "Un rideau ou une porte bloqués"],
  ["La porte automatique est bloquée", "Un rideau ou une porte bloqués"],
  ["Dépannage urgent", "Un dépannage urgent"],
  ["Chute dans l'escalier d'un client", "Un client blessé"],
])("C06-334 à C06-338 : %s", async (q, titre) => {
  expect((await bloc(q)).titre).toBe(titre);
});

it.each([
  "La porte d'entrée est bloquée et il y a le feu",
  "La porte est coincée et ça brûle dans la cuisine",
  "Le rideau est bloqué et il y a de la fumée",
  "Il y a le feu et la sortie de secours est fermée à clé",
  "Incendie, on ne peut pas sortir par la porte",
])("CA15-244 : le feu passe avant la porte : %s", async (q) => {
  const b = await bloc(q);
  expect(b.titre).toBe("Un feu et une sortie bloquée");
  expect(b.texte).toContain("18 ou le 112");
});
it.each(["La porte coupe-feu est bloquée", "La porte du four est bloquée et il fume", "La porte est bloquée"])(
  "sans incendie, la porte garde sa réponse : %s",
  async (q) => {
    expect((await bloc(q)).titre).not.toBe("Un feu et une sortie bloquée");
  },
);

it.each(["Il y a de la fumée", "Vite, il y a beaucoup de fumée partout", "On a de la fumée noire"])(
  "CA15-244 : %s",
  async (q) => {
    expect((await bloc(q)).titre).toBe("De la fumée ou une odeur de brûlé");
  },
);

it("les questions voisines gardent leur réponse", async () => {
  expect((await bloc("Quelles sont les ventes de fours à emporter ?")).sujet).toBe("ca");
  expect((await bloc("Ventes en terrasse par grand froid")).sujet).toBe("ca");
  expect((await bloc("Un salarié a volé dans la caisse")).titre).toBe("Un salarié et de l'argent disparu");
  expect((await bloc("J'ai une chute des ventes chez les clients du midi")).titre).not.toBe("Un client blessé");
  expect((await bloc("La porte de la chambre froide ne ferme plus")).titre).toBe("Un appareil froid à vérifier");
  expect((await bloc("Que faire si un salarié est inapte ?")).titre).toBe("Un salarié déclaré inapte");
  // « Budget réparations » donnait l'objectif de chiffre d'affaires.
  expect((await bloc("Budget réparations")).sujet).not.toBe("objectif");
});
