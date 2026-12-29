/** Audit 360°, chantier 06, tours 76 et 77 : passage prévu d'un dépanneur (C06-211, C06-212). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { pool } from "@/lib/db/pool";
import { dayWords, newsText, visitMoment } from "@/lib/maintenance/passage";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { maintenanceTodos, runMaintenanceReminders } from "@/lib/services/administratif/administratif-entretien";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { cancelIntervention, recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { setIssueStatus } from "@/lib/services/compliance/maintenance-etat";
import { planEquipmentVisit, plannedVisits } from "@/lib/services/compliance/maintenance-passages";
import { addIssueNote, issueNotes } from "@/lib/services/compliance/maintenance-suivi";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre } from "@/lib/services/steering/ialtair";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const day = (n: number) => todayParis(new Date(Date.now() + n * 86_400_000));
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: { id: string; name: string }, four: string, hotte: string;
const todos = async (today = day(0)) =>
  (await maintenanceTodos(A.ctx, est, { multi: false, today })).map((t) => `${t.title} | ${t.detail}`);
const issueVisit = async (id: string) => (await plannedVisits(A.ctx.organizationId, "maintenance_issue", [id])).get(id);
const serviceVisit = async () => (await plannedVisits(A.ctx.organizationId, "equipment", [hotte])).get(hotte);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Passage");
  B = await makeTenant("PassageVoisin");
  const co = await createCompany(A.ctx, { legalName: "Passage SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })) as typeof est;
  await addStarterEquipment(A.ctx, est.id, [
    { name: "Four", kind: "four", location: "" },
    { name: "Hotte", kind: "hotte", location: "" },
  ]);
  const rows = await listEquipment(A.ctx, [est.id]);
  four = rows.find((e) => e.name === "Four")!.id;
  hotte = rows.find((e) => e.name === "Hotte")!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("passage prévu d'un dépanneur", () => {
  it("règles : la nouvelle dit le jour, passé, proche ou plus tard", () => {
    expect(dayWords("2026-12-31")).toBe("jeudi 31/12/2026");
    expect(newsText({ text: "Vers 14 h", visitOn: "2026-12-31" })).toBe("Passage prévu jeudi 31/12/2026 : Vers 14 h");
    expect(newsText({ text: "", visitOn: null })).toBe("Passage prévu annulé");
    expect(newsText({ text: "Pièce commandée" })).toBe("Pièce commandée");
    expect(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"].map((d) => visitMoment(d, "2026-12-31"))).toEqual([
      "passe",
      "proche",
      "proche",
      "prevu",
    ]);
  });

  it("C06-211 : panne avec un jour de passage, plus « à prendre en charge », rappelée la veille puis à noter", async () => {
    const id = (await reportIssue(A.ctx, { equipmentId: four, title: "Porte cassée", severity: "genant" }, null)).id;
    expect(await todos()).toEqual([expect.stringMatching(/^Panne à prendre en charge : Four/)]);
    await expect(addIssueNote(A.ctx, id, "", undefined, day(-1))).rejects.toThrow(/déjà passé/);
    await expect(addIssueNote(A.ctx, id, "", undefined, "2026-02-30")).rejects.toThrow(/incomplète/);
    await expect(addIssueNote(A.ctx, id, "", undefined, null)).rejects.toThrow(/Aucun passage/);
    await Promise.all([addIssueNote(A.ctx, id, "", undefined, day(5)), addIssueNote(A.ctx, id, "", undefined, day(5))]);
    expect((await issueNotes(A.ctx, [id])).get(id)).toMatchObject([{ text: "", visitOn: day(5) }]);
    // Une nouvelle sans date garde le rendez-vous.
    await addIssueNote(A.ctx, id, "Pièce commandée");
    expect(await issueVisit(id)).toBe(day(5));
    expect(await todos()).toEqual([]);
    expect(await todos(day(4))).toEqual(["Dépanneur attendu : Four | demain, Porte cassée"]);
    expect(await todos(day(5))).toEqual(["Dépanneur attendu : Four | aujourd'hui, Porte cassée"]);
    expect(await todos(day(6))).toEqual([expect.stringMatching(/^Passage à noter : Four \| Porte cassée, prévu/)]);
    // Annulé : la panne redemande quelqu'un. Un voisin ne lit rien.
    expect((await plannedVisits(B.ctx.organizationId, "maintenance_issue", [id])).size).toBe(0);
    await addIssueNote(A.ctx, id, "", undefined, null);
    expect(await issueVisit(id)).toBeUndefined();
    expect(await todos()).toEqual([expect.stringMatching(/^Panne à prendre en charge/)]);
    // Le dépanneur est passé sans finir : le rendez-vous est terminé, la panne reste ouverte.
    await addIssueNote(A.ctx, id, "", undefined, day(0));
    await recordIntervention(A.ctx, {
      equipmentId: four,
      issueId: id,
      performedOn: day(0),
      kind: "curative",
      description: "Mesures prises",
    });
    expect(await issueVisit(id)).toBeUndefined();
    await setIssueStatus(A.ctx, { id, status: "resolu", resolution: "Porte changée" });
  });

  it("C06-212 : rendez-vous d'entretien pris, l'accueil ne demande plus d'appeler ; terminé par l'entretien noté", async () => {
    await saveEquipmentDetails(A.ctx, hotte, { serviceEveryMonths: "6", installedOn: day(-400) });
    expect(await todos()).toEqual([expect.stringMatching(/^Entretien en retard : Hotte/)]);
    await expect(planEquipmentVisit(B.ctx, hotte, day(3))).rejects.toThrow(/introuvable/);
    await expect(planEquipmentVisit(A.ctx, "pas-un-id", day(3))).rejects.toThrow(/introuvable/);
    await expect(planEquipmentVisit({ ...A.ctx, role: "staff" }, hotte, day(3))).rejects.toThrow();
    await planEquipmentVisit(A.ctx, hotte, day(3));
    await planEquipmentVisit(A.ctx, hotte, day(4));
    expect(await serviceVisit()).toBe(day(4));
    expect(await todos()).toEqual([]);
    expect(await todos(day(3))).toEqual(["Dépanneur attendu : Hotte | demain, entretien"]);
    // La cloche ne dit que le passage resté sans suite.
    expect(await runMaintenanceReminders(new Date(Date.now() + 2 * 86_400_000), 11)).toBe(0);
    expect(await runMaintenanceReminders(new Date(Date.now() + 6 * 86_400_000), 11)).toBe(1);
    await planEquipmentVisit(A.ctx, hotte, null);
    expect(await todos()).toEqual([expect.stringMatching(/^Entretien en retard : Hotte/)]);
    await planEquipmentVisit(A.ctx, hotte, day(0));
    const done = { equipmentId: hotte, performedOn: day(0), description: "Dégraissage" };
    await recordIntervention(A.ctx, { ...done, kind: "curative", description: "Ampoule changée" });
    expect(await serviceVisit()).toBe(day(0));
    const i = await recordIntervention(A.ctx, { ...done, kind: "preventive" });
    expect(await serviceVisit()).toBeUndefined();
    // Intervention annulée : le rendez-vous est de nouveau attendu.
    await cancelIntervention(A.ctx, i.id, "Erreur de saisie");
    expect(await serviceVisit()).toBe(day(0));
  });
});

describe("un rendez-vous se termine seulement quand il a eu lieu (C06-241, C06-242)", () => {
  it("une ancienne visite recopiée après coup garde le rendez-vous, une visite plus tard le termine", async () => {
    await planEquipmentVisit(A.ctx, hotte, day(10));
    const visite = { equipmentId: hotte, kind: "preventive" as const, description: "Ancien dégraissage" };
    await recordIntervention(A.ctx, { ...visite, performedOn: day(-90) });
    expect(await serviceVisit()).toBe(day(10));
    // Passé ce matin, il revient dans dix jours : noter la visite du jour garde le retour prévu.
    await recordIntervention(A.ctx, { ...visite, performedOn: day(0), description: "Moteur vérifié" });
    expect(await serviceVisit()).toBe(day(10));
    await planEquipmentVisit(A.ctx, hotte, null);
  });

  it("panne marquée réparée puis rouverte : l'ancien rendez-vous ne revient pas, elle est de nouveau à prendre en charge", async () => {
    const id = (await reportIssue(A.ctx, { equipmentId: four, title: "Vitre fendue", severity: "genant" }, null)).id;
    await addIssueNote(A.ctx, id, "", undefined, day(3));
    await setIssueStatus(A.ctx, { id, status: "resolu", resolution: "Vitre changée par nos soins" });
    await setIssueStatus(A.ctx, { id, status: "ouvert" });
    expect(await issueVisit(id)).toBeUndefined();
    expect(await todos()).toContainEqual(expect.stringMatching(/^Panne à prendre en charge : Four/));
    await addIssueNote(A.ctx, id, "", undefined, day(4));
    expect(await issueVisit(id)).toBe(day(4));
    await setIssueStatus(A.ctx, { id, status: "resolu", resolution: "Vitre changée" });
  });
});

describe("IA.LTAIR dit quand passe le dépanneur (C06-214)", () => {
  const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
  const bloc = async (q: string, ctx = A.ctx, now = new Date()) => (await repondre(ctx, q, vue, null, now)).blocs[0]!;
  it("le prochain passage, puis un passage dépassé, puis rien", async () => {
    const issue = await reportIssue(
      A.ctx,
      { equipmentId: four, title: "Joint de porte usé", severity: "genant" },
      null,
    );
    await addIssueNote(A.ctx, issue.id, "", undefined, day(2));
    await planEquipmentVisit(A.ctx, hotte, day(5));
    for (const q of [
      "Quand passe le dépanneur ?",
      "Le frigoriste vient quand ?",
      "Quand est-ce que vient le plombier ?",
    ]) {
      const b = await bloc(q);
      expect(b.texte, q).toBe(`Prochain passage ${dayWords(day(2))}, pour « Four ».`);
      expect(b.tableau!.lignes.map((l) => l[0])).toEqual(["Four", "Hotte"]);
    }
    const plusTard = await bloc("Quand passe le dépanneur ?", A.ctx, new Date(Date.now() + 3 * 86_400_000));
    expect(plusTard.texte).toMatch(/pour « Hotte »\. 1 passage prévu à une date dépassée, sans intervention notée\.$/);
    expect((await bloc("Quand est passé le dépanneur la dernière fois ?")).titre).not.toBe("Passages prévus");
    expect(JSON.stringify(await bloc("Quand passe le dépanneur ?", B.ctx))).not.toMatch(/Four|Hotte/);
    await addIssueNote(A.ctx, issue.id, "", undefined, null);
    await planEquipmentVisit(A.ctx, hotte, null);
    expect(JSON.stringify(await bloc("Quand passe le dépanneur ?"))).toMatch(/Aucune date de passage/);
  });

  it("« La hotte est aux normes ? » : ses dates, ou le dire quand rien n'est noté (C06-464)", async () => {
    const co = await createCompany(B.ctx, { legalName: "Voisin SAS" });
    const bEst = (await createEstablishment(B.ctx, { companyId: co.id, name: "Cantine Fictive" })).id;
    const rien = await bloc("La hotte est aux normes ?", B.ctx);
    expect([rien.titre, rien.certitude]).toEqual(["Entretien de la hotte", "absente"]);
    await addRegisterEntry(
      B.ctx,
      { establishmentId: bEst, kind: "controle", topic: "hotte", performedOn: day(-3) },
      day(0),
    );
    expect(JSON.stringify(await bloc("La hotte est aux normes ?", B.ctx))).toContain(
      day(-3).split("-").reverse().join("/"),
    );
    // Deux restaurants : celui qui n'a rien de noté est nommé, et non passé sous silence (C06-466).
    await createEstablishment(B.ctx, { companyId: co.id, name: "Comptoir Fictif" });
    const deux = await bloc("La hotte est aux normes ?", B.ctx);
    expect(deux.texte).toContain("Cantine Fictive : dernier nettoyage");
    expect(deux.texte).toContain("Comptoir Fictif : aucun nettoyage noté");
    // Sans le droit d'ouvrir le registre : on le dit, sans affirmer que rien n'est noté.
    const ferme = {
      ...B.ctx,
      role: "manager",
      permissions: new Set(PERMISSIONS.filter((p) => p !== "compliance.view")),
    };
    const muet = JSON.stringify(await bloc("La hotte est aux normes ?", ferme as typeof B.ctx));
    expect(muet).toContain("votre compte n'ouvre pas le registre");
    expect(muet).not.toContain("Aucun entretien de hotte n'est noté");
  });
});
