/** Audit 360°, chantier 06, tours 87 à 89 : une facture comptée une seule fois, historique dans l'ordre, équipements lus par IA.LTAIR. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { listIssues } from "@/lib/services/compliance/maintenance-lecture";
import { recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { setIssueStatus } from "@/lib/services/compliance/maintenance-etat";
import { addQuote, decideQuote } from "@/lib/services/compliance/maintenance-devis";
import { attachInvoice, autoLinkInvoices, invoiceElsewhere } from "@/lib/services/compliance/maintenance-factures";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre } from "@/lib/services/steering/ialtair";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
const jour = (n: number) => todayParis(new Date(Date.now() + n * 86_400_000));
const fr = (d: string) => d.split("-").reverse().join("/");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, four: string, hotte: string, frigo: string;
const bloc = async (q: string, ctx = A.ctx) => (await repondre(ctx, q, vue)).blocs[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Factures");
  B = await makeTenant("FacturesVoisin");
  const co = await createCompany(A.ctx, { legalName: "Factures SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  await addStarterEquipment(A.ctx, est, [
    { name: "Four mixte", kind: "four", location: "Cuisine" },
    { name: "Hotte", kind: "hotte", location: "" },
    { name: "Lave-linge", kind: "autre", location: "" },
  ]);
  const rows = await listEquipment(A.ctx, [est]);
  const id = (n: string) => rows.find((x) => x.name === n)!.id;
  [four, hotte, frigo] = [id("Four mixte"), id("Hotte"), id("Lave-linge")];
});
afterAll(async () => {
  await pool.end();
});

describe("une facture comptée une seule fois (C06-227, C06-228)", () => {
  const panne = async (equipmentId: string, title: string) => {
    const i = await reportIssue(A.ctx, { equipmentId, title, severity: "genant" }, null);
    const q = await addQuote(A.ctx, { issueId: i.id, repairer: "Gaz Fictif", amountHt: "300" }, null);
    await decideQuote(A.ctx, { id: q.id, decision: "valide" });
    return i.id;
  };
  const pennylane = (n: string) =>
    db.insert(schema.pennylaneRecords).values({
      organizationId: A.org.id,
      establishmentId: est,
      kind: "supplier_invoice",
      externalId: `ext-${n}`,
      number: n,
      label: "Facture Gaz Fictif",
      thirdParty: "GAZ FICTIF",
      date: T,
      amount: "360.00",
      raw: { currency_amount_before_tax: "300.00" },
    });

  it("déposée sur une panne, elle n'est pas rattachée à une autre quand Pennylane l'apporte", async () => {
    const un = await panne(four, "Brûleur éteint"),
      deux = await panne(hotte, "Moteur bruyant");
    await attachInvoice(
      A.ctx,
      { issueId: un, repairer: "Gaz Fictif", invoiceNumber: "F-2026 / 12", amountHt: "300" },
      null,
    );
    await pennylane("f2026-12");
    expect(await autoLinkInvoices(A.org.id, est)).toBe(0);
    // Sa propre facture, elle, est rattachée.
    await pennylane("F2026-13");
    expect(await autoLinkInvoices(A.org.id, est)).toBe(1);
    const [liee] = await db
      .select({ n: schema.maintenanceInvoices.invoiceNumber })
      .from(schema.maintenanceInvoices)
      .where(and(eq(schema.maintenanceInvoices.issueId, deux), isNull(schema.maintenanceInvoices.cancelledAt)));
    expect(liee!.n).toBe("F2026-13");
  });

  it("le même numéro noté ailleurs est dit, un autre réparateur ne l'est pas", async () => {
    const note = (repairer: string) =>
      attachInvoice(A.ctx, { equipmentId: frigo, repairer, invoiceNumber: "F2026-12", amountHt: "300" }, null);
    const r = await note("Gaz Fictif");
    expect(await invoiceElsewhere(A.ctx, r.id)).toMatchObject({
      equipmentName: "Four mixte",
      issueTitle: "Brûleur éteint",
    });
    expect(await invoiceElsewhere(A.ctx, (await note("Plomberie Durand")).id)).toBeNull();
    expect(await invoiceElsewhere(B.ctx, r.id)).toBeNull();
    expect(await invoiceElsewhere(A.ctx, "x")).toBeNull();
  });
});

it("l'historique va du plus récent au plus ancien, quelle que soit la gravité (C06-229)", async () => {
  const vieille = await reportIssue(
    A.ctx,
    { equipmentId: frigo, title: "Vieille et bloquante", severity: "bloquant" },
    null,
  );
  await db
    .update(schema.maintenanceIssues)
    .set({ reportedAt: new Date(Date.now() - 300 * 86_400_000) })
    .where(eq(schema.maintenanceIssues.id, vieille.id));
  const recente = await reportIssue(
    A.ctx,
    { equipmentId: frigo, title: "Récente et mineure", severity: "mineur" },
    null,
  );
  for (const { id } of [vieille, recente]) await setIssueStatus(A.ctx, { id, status: "resolu", resolution: "Fait" });
  const xs = (await listIssues(A.ctx, est)).map((i) => i.title);
  expect(xs.indexOf("Récente et mineure")).toBeLessThan(xs.indexOf("Vieille et bloquante"));
  expect(xs.indexOf("Moteur bruyant")).toBeLessThan(xs.indexOf("Récente et mineure"));
});

describe("IA.LTAIR lit la fiche des équipements (C06-230 à C06-235)", () => {
  it("dernier et prochain entretien, même sans contrôle au registre", async () => {
    await recordIntervention(A.ctx, {
      equipmentId: hotte,
      performedOn: jour(-200),
      kind: "preventive",
      provider: "Air Fictif",
      description: "Dégraissage",
      nextDueOn: jour(-20),
      costHt: "180",
    });
    for (const q of ["Prochain entretien de la hotte ?", "La hotte est-elle entretenue ?"])
      expect((await bloc(q)).texte).toBe(
        `« Hotte » : dernier entretien le ${fr(jour(-200))}, prochain en retard depuis le ${fr(jour(-20))}.`,
      );
    expect((await bloc("Le four a été révisé quand ?")).texte).toMatch(/aucun entretien passé n'est noté/);
  });

  it("pannes bloquantes, et un appareil qui remarche", async () => {
    expect((await bloc("Quelles pannes sont bloquantes ?")).texte).toMatch(/^Aucune panne bloquante\. 2 autres/);
    await reportIssue(A.ctx, { equipmentId: frigo, title: "Ne tourne plus", severity: "bloquant" }, null);
    const b = await bloc("Quelles pannes sont bloquantes ?");
    expect(b.texte).toBe("1 panne bloquante à réparer, sur 3 pannes en cours.");
    expect(b.tableau!.lignes[0]!.slice(0, 2)).toEqual(["Lave-linge", "Ne tourne plus"]);
    expect((await bloc("Le lave-linge remarche")).texte).toMatch(/encore noté en panne.*« Marquer réparée »/);
  });

  it("dépenses de réparation, par équipement ou par réparateur, réservées à qui voit les montants", async () => {
    const annee = await bloc("Combien j'ai dépensé en réparations cette année ?");
    expect(annee.titre).toBe("Réparations et entretien");
    const qui = await bloc("Quel réparateur coûte le plus cher ?");
    expect(qui.tableau!.lignes[0]![0]).toBe("Gaz Fictif");
    const employe = { ...A.ctx, role: "staff" as const };
    expect((await bloc("Quel réparateur coûte le plus cher ?", employe)).texte).not.toContain("€");
  });

  it("marque, mise en service, liste et garantie terminée", async () => {
    await saveEquipmentDetails(A.ctx, four, {
      brand: "Marque Fictive",
      model: "X1",
      installedOn: "2024-03-01",
      purchasePriceHt: "4000",
      warrantyUntil: "2026-03-01",
    });
    const age = (await bloc("Quel âge a le four ?")).texte;
    expect(age).toMatch(/Marque Fictive X1, en service depuis le 01\/03\/2024, acheté 4.000,00.€ HT/);
    expect((await bloc("Quel âge a le four ?", { ...A.ctx, role: "staff" as const })).texte).not.toContain("€");
    expect((await bloc("Combien de fours j'ai ?")).tableau!.lignes).toEqual([
      ["Four mixte", "Cuisine", "Panne en cours"],
    ]);
    expect((await bloc("Liste de mes équipements")).tableau!.lignes).toHaveLength(3);
    expect((await bloc("Quels équipements ne sont plus sous garantie ?")).texte).toBe(
      "La garantie de 1 équipement est terminée.",
    );
  });

  it("coupures, disjoncteur et durée de conservation des rapports", async () => {
    expect((await bloc("Où est la coupure de gaz ?")).titre).toBe("Coupures de gaz et d'électricité");
    expect((await bloc("Le disjoncteur saute")).titre).toBe("Le disjoncteur saute");
    expect((await bloc("Coupure de courant pendant 3 heures, le poisson est encore bon ?")).titre).toBe(
      "Coupure de courant et produits froids",
    );
    expect((await bloc("Combien de temps garder les rapports de contrôle ?")).texte).toMatch(/^5 ans/);
    expect((await bloc("Les alarmes ont été testées quand ?")).titre).toMatch(/Alarme/);
  });

  it("un lieu ou un plat n'est pas un équipement (CA06-02)", async () => {
    await addStarterEquipment(A.ctx, est, [{ name: "Frigo cuisine", kind: "refrigerateur", location: "" }]);
    for (const q of [
      "Combien coûte mon équipe en cuisine ?",
      "Combien coûte un plat en cuisine ?",
      "Combien m'a coûté la cuisine ce mois-ci ?",
      "Combien coûte le ménage de la cuisine ?",
      "Combien a coûté le personnel de cuisine en novembre ?",
      "Quel âge a mon chef de cuisine ?",
      "Combien de couteaux en cuisine j'ai ?",
      "Combien a coûté le poulet au four ?",
    ]) {
      const b = await bloc(q);
      expect(["Fiche de l'équipement", "Vos équipements"], q).not.toContain(b.titre);
    }
    expect((await bloc("Combien coûte mon équipe en cuisine ?")).titre).toMatch(/[Mm]asse salariale/);
    for (const q of ["Quel âge a le frigo cuisine ?", "Quelle est la marque du frigo ?"])
      expect((await bloc(q)).texte, q).toMatch(/^« Frigo cuisine »/);
    expect((await bloc("Le frigo remarche")).texte).toMatch(/« Frigo cuisine » : il n.y a rien à clôturer/);
  });

  it("les autres sujets gardent leur réponse", async () => {
    for (const [q, titre] of [
      ["J'ai combien de salariés ?", "Effectif"],
      ["Quelles sont mes charges ce mois-ci ?", "Charges"],
      ["Combien d'équipements sont en panne ?", "Matériel en panne"],
      ["Combien de temps garder les relevés de température ?", "Garder les relevés d'hygiène"],
    ] as const)
      expect((await bloc(q)).titre, q).toBe(titre);
  });
});
