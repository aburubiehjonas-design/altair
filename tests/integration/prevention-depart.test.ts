/** Audit 360°, chantier 06, tours 80 et 81 : équipements à récupérer au départ, prévention dite par IA.LTAIR. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { preventionDemandee } from "@/lib/services/steering/ialtair-prevention";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addSafetyTraining } from "@/lib/services/administratif/administratif-formations";
import { gearToReturn, markGearReturned } from "@/lib/services/administratif/administratif-rendus";
import { workGear } from "@/lib/services/administratif/administratif-remises";
import { safetyTodos } from "@/lib/services/administratif/administratif-securite";
import { publishDuerp } from "@/lib/services/compliance/compliance-duerp-versions";
import { saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addQuote } from "@/lib/services/compliance/maintenance-devis";
import { registresExportes } from "@/lib/services/compliance/privacy-export-salarie-travail";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { cancelRegisterEntry } from "@/lib/services/compliance/registers-corrections";
import { reparationDemandee } from "@/lib/services/steering/ialtair-reparations";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { endContract } from "@/lib/services/team/team-contrats";
import { todayParis } from "@/lib/web/scope";
import { eq } from "drizzle-orm";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
const ago = (days: number) => todayParis(new Date(Date.now() - days * 86_400_000));
const fr = (d: string) => d.split("-").reverse().join("/");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sacha: string;
const bloc = async (q: string, ctx = A.ctx) => (await repondre(ctx, q, vue)).blocs[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Prevention");
  B = await makeTenant("PreventionVoisin");
  const co = await createCompany(A.ctx, { legalName: "Prevention SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  sacha = (
    await createEmployee(A.ctx, { establishmentId: est, team: "Cuisine", firstName: "Sacha", birthName: "Fictif" })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("équipements à récupérer au départ (C06-215, C06-216)", () => {
  it("seulement ce qui n'est ni rendu ni annulé, pour qui gère le registre", async () => {
    const give = (topic: string, performedOn: string) =>
      addRegisterEntry(A.ctx, { establishmentId: est, kind: "epi", employeeId: sacha, topic, performedOn }, T);
    const old = await give("chaussures", ago(60));
    await give("chaussures", ago(3));
    const tablier = await give("tablier", ago(3));
    const wrong = await give("tenue", ago(3));
    await cancelRegisterEntry(A.ctx, wrong.id, "Mauvaise personne");
    const held = () => gearToReturn(A.ctx, sacha);
    expect(await held()).toEqual({
      titles: ["Chaussures de sécurité antidérapantes", "Tablier de protection"],
      establishmentId: est,
    });
    expect(await gearToReturn({ ...A.ctx, role: "viewer" }, sacha)).toBeNull();
    expect(await gearToReturn({ ...A.ctx, establishmentIds: [] }, sacha)).toBeNull();
    expect(await gearToReturn(B.ctx, sacha)).toBeNull();
    expect(await gearToReturn(A.ctx, "pas-un-id")).toBeNull();
    // Une paire rendue, l'autre non : les chaussures restent demandées.
    await markGearReturned(A.ctx, old.id, T, T);
    await markGearReturned(A.ctx, tablier.id, T, T);
    expect((await held())!.titles).toEqual(["Chaussures de sécurité antidérapantes"]);
    // Les données remises au salarié disent aussi le retour.
    const [csv] = await registresExportes({
      dbx: db,
      org: A.ctx.organizationId,
      mine: (t) => eq(t.employeeId as typeof schema.registerEntries.employeeId, sacha),
    });
    const text = new TextDecoder().decode(csv!.bytes as Uint8Array);
    expect(text).toContain("Rendu le");
    expect(text.split("\n").filter((x) => x.includes(T)).length).toBeGreaterThanOrEqual(2);
  });
  it("la fin de contrat rend le salarié concerné", async () => {
    const [c] = await db
      .insert(schema.employeeContracts)
      .values({
        organizationId: A.ctx.organizationId,
        employeeId: sacha,
        kind: "cdi",
        startDate: ago(90),
        position: "Cuisine",
        createdBy: A.ctx.userId,
      })
      .returning();
    expect((await endContract(A.ctx, c!.id, { endDate: T, endReason: "demission" })).employeeId).toBe(sacha);
  });
  it("C06-218 : l'accueil le rappelle le lendemain du dernier jour, un mois au plus, sans nom", async () => {
    const day = (n: number) => ago(-n);
    const todo = async (today: string) =>
      (await safetyTodos(A.ctx, { id: est, name: "Bistrot Fictif" }, { rh: false, multi: false, today })).filter((t) =>
        t.key.startsWith("securite-a-rendre"),
      );
    expect(await todo(T)).toEqual([]);
    const [t] = await todo(day(1));
    expect(t).toMatchObject({
      title: "Équipements à récupérer auprès d'un salarié parti",
      detail: `dernier jour le ${fr(T)}`,
      level: "semaine",
    });
    expect(JSON.stringify(t)).not.toContain("Sacha");
    expect(await todo(day(31))).toEqual([]);
    const gear = await workGear(A.ctx, est, day(1));
    for (const g of gear.filter((x) => !x.cancelledAt && !x.returnedOn)) await markGearReturned(A.ctx, g.id, T, T);
    expect(await todo(day(1))).toEqual([]);
  });
});

describe("IA.LTAIR dit où en est la prévention (C06-217)", () => {
  it("reconnaît l'état, laisse les règles et les définitions aux autres réponses", () => {
    for (const q of ["le document unique est a jour", "ou en est le duerp", "des actions de prevention en retard"])
      expect(preventionDemandee(q), q).toBe("duerp");
    expect(preventionDemandee("qui est secouriste")).toBe("secouristes");
    expect(preventionDemandee("qui a la formation incendie")).toBe("formations");
    for (const q of [
      "c est quoi le duerp",
      "le duerp est il obligatoire",
      "combien de secouristes il faut",
      "formation securite alimentaire",
      "quand mettre a jour le duerp",
      "qui est en retard",
    ])
      expect(preventionDemandee(q), q).toBeNull();
  });
  it("document unique : jamais publié, à jour, puis une action en retard", async () => {
    expect((await bloc("Le document unique est à jour ?")).texte).toMatch(/^Aucune version n'est publiée\./);
    const u = await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Cuisine" });
    await saveDuerpRisk(A.ctx, { unitId: u.id, hazard: "coupure", situation: "Couteaux" });
    await publishDuerp(A.ctx, est, { note: "Création", authorName: "Direction Fictive" });
    expect((await bloc("Où en est le DUERP ?")).texte).toBe(
      `Il est à jour, dernière version le ${fr(T)}. Aucune action de prévention à faire. 1 risque au total : aucun élevé, 1 à évaluer.`,
    );
    await saveDuerpRisk(A.ctx, {
      unitId: u.id,
      hazard: "brulure",
      situation: "Friteuse",
      plannedAction: "Gants",
      actionStatus: "a_faire",
      actionDue: ago(5),
    });
    const b = await bloc("Quelles actions de prévention sont en retard ?");
    expect(b.texte).toMatch(
      /^Des changements attendent d'être publiés, .* 1 action de prévention à faire, dont 1 en retard\. 2 risques au total : aucun élevé, 2 à évaluer\.$/,
    );
    expect(b.liens).toEqual([{ href: "/rh/duerp", label: "Ouvrir le document unique" }]);
    expect((await bloc("C'est quoi le DUERP ?")).titre).toBe("Le document unique des risques (DUERP)");
  });
  it("secouristes et formations : des nombres, jamais un nom", async () => {
    expect((await bloc("Qui est secouriste ?")).texte).toBe("Aucun secouriste à jour n'est noté.");
    const alix = (
      await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Alix", birthName: "Fictif" })
    ).id;
    const train = (category: "sst" | "incendie", doneOn: string, validUntil?: string) =>
      addSafetyTraining(A.ctx, { establishmentId: est, employeeId: alix, category, doneOn, validUntil }, T);
    await train("sst", ago(30));
    await train("incendie", ago(400), ago(10));
    const s = await bloc("On a combien de secouristes ?");
    expect(s.texte).toBe("Sauveteur secouriste du travail (SST) : 1 personne à jour.");
    const f = await bloc("Qui a la formation incendie ?");
    expect(f.texte).toMatch(
      new RegExp(`1 formation à renouveler, dont 1 à une date dépassée, la première le ${fr(ago(10))}`),
    );
    expect(JSON.stringify([s, f])).not.toContain("Alix");
    // Sans le droit : aucun nombre, à qui demander et quoi faire si quelqu'un est blessé (C06-326).
    const sans = await bloc("Qui est secouriste ?", { ...A.ctx, role: "cuisine" });
    expect(sans.sujet).toBe("definition");
    expect(sans.texte).toContain("demandez à la direction");
    expect(sans.texte).not.toContain("à jour");
  });
});

describe("IA.LTAIR : devis, garantie et numéro de série (C06-219, C06-220)", () => {
  it("laisse les autres devis et garanties à leurs réponses", () => {
    expect(reparationDemandee("quels devis attendent mon accord")).toBe("devis");
    expect(reparationDemandee("le four est encore sous garantie")).toBe("garantie");
    expect(reparationDemandee("numero de serie du four")).toBe("serie");
    for (const q of [
      "devis pour un groupe a valider",
      "la garantie de mon assurance",
      "quelle est la garantie du loyer",
      "la caution du bail et sa garantie",
      "comment lire un devis",
      "combien de couverts hier",
    ])
      expect(reparationDemandee(q), q).toBeNull();
  });
  it("lit la fiche des équipements et les devis reçus", async () => {
    // Rien n'est encore noté : la réponse le dit, au lieu de ne pas comprendre.
    for (const q of ["Le four est encore sous garantie ?", "Quel est le numéro de série du four ?"])
      expect((await bloc(q)).texte, q).toMatch(/^Aucun équipement « four » n'est noté dans ALTAIR/);
    expect((await bloc("Quel est le numéro de série du mixeur ?")).texte).toMatch(/^Je ne reconnais pas/);
    await addStarterEquipment(A.ctx, est, [
      { name: "Four mixte", kind: "four", location: "" },
      { name: "Hotte", kind: "hotte", location: "" },
      { name: "Réserve 1", kind: "refrigerateur", location: "" },
      { name: "Équipement 12", kind: "autre", location: "" },
    ]);
    const rows = await listEquipment(A.ctx, [est]);
    const four = rows.find((x) => x.name === "Four mixte")!.id;
    const Q = schema.equipment;
    expect((await bloc("Quels devis attendent mon accord ?")).texte).toBe(
      "Aucun devis de réparation n'attend votre accord.",
    );
    expect((await bloc("Le four est encore sous garantie ?")).texte).toMatch(/n'est pas notée/);
    await db
      .update(Q)
      .set({ warrantyUntil: ago(-90), serialNumber: "FICTIF-42" })
      .where(eq(Q.id, four));
    expect((await bloc("Le four est encore sous garantie ?")).texte).toBe(
      `Oui, « Four mixte » est sous garantie jusqu'au ${fr(ago(-90))}.`,
    );
    expect((await bloc("Quel est le numéro de série du four ?")).texte).toBe("Four mixte : numéro de série FICTIF-42.");
    expect((await bloc("Le frigo est encore sous garantie ?")).texte).toMatch(/« Réserve 1 » n'est pas notée/);
    const liste = await bloc("Quels équipements sont encore sous garantie ?");
    expect(liste.tableau!.lignes).toEqual([["Four mixte", `Jusqu'au ${fr(ago(-90))}`]]);
    const issue = await reportIssue(A.ctx, { equipmentId: four, title: "Porte cassée", severity: "genant" }, null);
    await addQuote(A.ctx, { issueId: issue.id, repairer: "Dépannage Fictif", amountHt: "320", receivedOn: T }, null);
    const d = await bloc("Quels devis attendent mon accord ?");
    expect(d.texte).toBe("1 devis attend votre accord.");
    expect(d.tableau!.lignes[0]!.slice(0, 2)).toEqual(["Four mixte", "Dépannage Fictif"]);
    expect(d.tableau!.lignes[0]![2]).toMatch(/^320,00\s€ HT$/);
    // L'équipe suit la panne sans voir les montants ; une autre organisation ne voit rien.
    expect(JSON.stringify(await bloc("Quels devis attendent mon accord ?", { ...A.ctx, role: "staff" }))).not.toMatch(
      /320|Dépannage/,
    );
    expect(JSON.stringify(await bloc("Le numéro de série du four ?", B.ctx))).not.toContain("FICTIF-42");
  });
});
