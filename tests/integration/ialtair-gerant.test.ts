/** IA.LTAIR : questions d'un gérant jamais vues avant (trimestre, jour habituel, départs, avis cités, rappels, suites). */
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext, Permission } from "@/lib/auth/permissions";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { openCorrectiveActionTx } from "@/lib/services/haccp/haccp-corrective-commun";
import { repondre } from "@/lib/services/steering/ialtair";
import type { Reponse } from "@/lib/ialtair/reponse";
import { makeTenant, resetTestDatabase } from "./helpers";

const C = schema.employeeContracts,
  E = schema.employees;
const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string;

const poser = (q: string, ctx: AccessContext = A.ctx, avant: Reponse | null = null) =>
  repondre(ctx, q, vue, avant?.contexte ?? null, NOW);
const un = async (q: string, ctx: AccessContext = A.ctx) => (await poser(q, ctx)).blocs[0]!;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const seul = (permissions: Permission[]): AccessContext => ({
  ...A.ctx,
  role: "staff",
  permissions: new Set(permissions),
});
const personne = (T: typeof A, e: string, firstName: string, birthName: string) =>
  createEmployee(T.ctx, {
    establishmentId: e,
    team: "Salle",
    firstName,
    birthName,
    contract: {
      kind: "cdi",
      startDate: "2025-11-03",
      position: "Serveur",
      weeklyHours: "35",
      hourlyRateGross: "13",
    },
  });
/** Départ noté dans la fiche : date et motif du contrat. */
const partir = (T: typeof A, birthName: string, endDate: string, endReason: string | null) =>
  db
    .update(C)
    .set({ endDate, endReason })
    .where(
      and(
        eq(C.organizationId, T.ctx.organizationId),
        inArray(C.employeeId, db.select({ id: E.id }).from(E).where(eq(E.birthName, birthName))),
      ),
    );

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Gerant");
  B = await makeTenant("Autre");
  const co = (await createCompany(A.ctx, { legalName: "Gerant SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Chez Nino" })).id;
  const coB = (await createCompany(B.ctx, { legalName: "Autre SAS" })).id;
  estB = (await createEstablishment(B.ctx, { companyId: coB, name: "Le Voisin" })).id;
  await personne(A, est, "Camille", "Fictif");
  await personne(A, est, "Yanis", "Essai");
  await personne(A, est, "Noa", "Parti");
  await personne(A, est, "Sam", "Loin");
  await personne(B, estB, "Lou", "Voisin");
  await partir(A, "Parti", "2026-12-10", "demission");
  await partir(A, "Loin", "2025-12-31", null);
  // Le départ d'un autre compte ne doit jamais être compté.
  await partir(B, "Voisin", "2026-12-11", "demission");
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "gerant",
      rowCount: 6,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2026-01-05",
      periodTo: "2026-12-23",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    (
      [
        ["2026-01-05", "Steak", "10", "500.00"],
        ["2026-05-02", "Steak", "10", "700.00"],
        // Deux dimanches et deux jours de semaine.
        ["2026-12-13", "Steak", "2", "100.00"],
        ["2026-12-20", "Steak", "4", "300.00"],
        ["2026-12-16", "Café", "3", "50.00"],
        ["2026-12-17", "Steak", "3", "70.00"],
        ["2026-12-23", "Café", "5", "20.00"],
      ] as const
    ).map(([businessDate, product, quantity, ttc], i) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      batchId: batch!.id,
      businessDate,
      ticketRef: `T${i}`,
      formatVersion: 2,
      product,
      quantity,
      amountHt: ttc,
      vatRate: "0.1000",
      vatAmount: "0.00",
      amountTtc: ttc,
      covers: 2,
      rowHash: `gerant-${i}`,
    })),
  );
  const avis = (o: string, e: string, par: string, reviewedOn: string, rating: number, text: string | null) => ({
    organizationId: o,
    establishmentId: e,
    source: "google",
    reviewedOn,
    rating,
    text,
    author: "Prénom Privé",
    fingerprint: `${reviewedOn}-${rating}`,
    createdBy: par,
  });
  const a = [A.ctx.organizationId, est, A.ctx.userId] as const;
  await db
    .insert(schema.reviews)
    .values([
      avis(...a, "2026-12-01", 5, "Service parfait, nous reviendrons."),
      avis(...a, "2026-12-20", 5, null),
      avis(...a, "2026-12-15", 2, "Plat froid."),
      avis(B.ctx.organizationId, estB, B.ctx.userId, "2026-12-22", 1, "Avis du voisin."),
    ]);
});
afterAll(() => pool.end());

describe("périodes et jours habituels", () => {
  it("lit le premier trimestre et le premier semestre, et non le trimestre en cours", async () => {
    const t = await un("le chiffre du premier trimestre");
    expect(plat(t.texte)).toContain("500,00 € HT");
    expect(t.portee).toContain("du 1er janvier au 31 mars 2026");
    const s = await un("ca du 1er semestre");
    expect(plat(s.texte)).toContain("1 200,00 € HT");
  });
  it("donne la moyenne d'un dimanche normal, puis du mercredi demandé ensuite", async () => {
    const r = await poser("combien je fais un dimanche normal");
    expect(plat(r.blocs[0]!.texte)).toBe("200,00 € HT en moyenne le dimanche, sur 2 jours de vente.");
    expect(r.blocs[0]!.certitude).toBe("partielle");
    const m = await poser("et le mercredi ?", A.ctx, r);
    expect(plat(m.blocs[0]!.texte)).toContain("50,00 € HT en moyenne le mercredi, sur 1 jour");
  });
  it("« en semaine » veut dire du lundi au vendredi, sur les semaines entières passées", async () => {
    const b = await un("CA moyen par jour en semaine");
    expect(plat(b.texte)).toContain("60,00 € HT en moyenne par jour en semaine (du lundi au vendredi), sur 2 jours");
  });
  it("compare hier au même jour de la semaine d'avant, jamais à lui-même", async () => {
    const b = await un("hier on a fait plus que mercredi dernier ?");
    expect(plat(b.texte)).toContain("par rapport au mercredi 16/12/2026");
  });
  it("donne le CA moyen des mois terminés", async () => {
    const b = await un("ca moyen par mois");
    expect(plat(b.texte)).toContain("600,00 € HT en moyenne par mois, sur 2 mois terminés");
  });
  it("sans vente ces jours-là, ne donne aucun chiffre", async () => {
    const b = await un("combien je fais un lundi normal");
    expect(b).toMatchObject({ certitude: "absente", chiffres: [] });
  });
});

describe("l'équipe", () => {
  it("compte les démissions sans nom, sans celles d'un autre compte, et garde le sujet ensuite", async () => {
    const r = await poser("combien de personnes ont démissionné");
    const b = r.blocs[0]!;
    expect(b.titre).toBe("Démissions");
    expect(b.texte).toBe("1 démission notée, sur 2 contrats terminés, dont 1 sans motif noté.");
    expect(b.certitude).toBe("partielle");
    expect(JSON.stringify(b)).not.toMatch(/Camille|Yanis|Lou/);
    const avant = (await poser("et l'année dernière ?", A.ctx, r)).blocs[0]!;
    expect(avant.titre).toBe("Démissions");
    expect(avant.portee).toContain("2025");
    expect(avant.texte).toContain("Aucune démission notée");
  });
  it("un contrat suivi d'un autre dès le lendemain n'est pas un départ, comme sur la page RH (C02-251)", async () => {
    const [fini] = await db
      .select()
      .from(C)
      .where(and(eq(C.organizationId, A.ctx.organizationId), eq(C.endDate, "2025-12-31")));
    const suite = randomUUID();
    await db.insert(C).values({ ...fini!, id: suite, startDate: "2026-01-01", endDate: null, endReason: null });
    expect((await un("combien de personnes ont démissionné")).texte).toBe("1 démission notée, sur 1 contrat terminé.");
    await db.delete(C).where(eq(C.id, suite));
  });
  it("tait le motif des départs à qui ne gère pas les dossiers de l'équipe (C13-047)", async () => {
    const b = await un("combien de personnes ont démissionné", seul(["team.view"]));
    expect(b.texte).toBe("2 contrats terminés. Les motifs sont réservés à ceux qui gèrent les dossiers de l'équipe.");
    expect(JSON.stringify(b)).not.toMatch(/émission/);
  });
  it("refuse les départs sans le droit de voir l'équipe, et les visites médicales sans le droit sensible", async () => {
    expect((await un("combien de personnes ont démissionné", seul(["sales.view"]))).sujet).toBe("refus");
    const v = await un("visite médicale à prévoir", seul(["team.view", "compliance.view"]));
    expect(v.texte).toBe("Votre compte ne peut pas voir les visites médicales.");
    expect(v.tableau).toBeUndefined();
  });
  it("donne la fin d'un contrat, ou les contrats qui se terminent sur la période", async () => {
    expect((await un("quand finit le contrat de camille")).texte).toBe(
      "Le contrat de Camille Fictif n'a pas de date de fin.",
    );
    expect((await un("combien de contrats se terminent en janvier")).texte).toBe(
      "Aucun contrat ne se termine du 01/01/2027 au 31/01/2027.",
    );
    expect((await un("mon chef coûte combien")).titre).toBe("Salaire d'une personne");
  });
  it("change de personne sans perdre les heures demandées", async () => {
    const r = await poser("les heures de camille en novembre");
    const s = (await poser("et yanis ?", A.ctx, r)).blocs[0]!;
    expect(s.titre).toBe("Heures de travail");
    expect(s.portee).toContain("novembre 2026");
  });
  it("« et Yanis ? » pose la même question pour l'autre personne", async () => {
    const r = await poser("camille travaille quand");
    expect(r.blocs[0]!.titre).toContain("Camille");
    const s = (await poser("et Yanis ?", A.ctx, r)).blocs[0]!;
    expect(s.titre).toContain("Yanis");
    expect(s.titre).not.toContain("Camille");
  });
});

describe("avis, rappels et ventes", () => {
  it("cite le meilleur avis avec son texte, jamais son auteur ni l'avis d'un autre compte", async () => {
    const b = await un("quel est le meilleur avis");
    expect(b.texte).toContain("Le meilleur avis : 5 sur 5, le 01/12/2026.");
    expect(b.tableau!.lignes[0]).toEqual(["5 sur 5", "01/12/2026", "Service parfait, nous reviendrons."]);
    expect((await un("le pire avis")).texte).toContain("Le plus mauvais avis : 2 sur 5");
    expect(JSON.stringify(await un("les derniers avis"))).not.toMatch(/Privé|voisin/);
  });
  it("répond sur les rappels officiels, et non sur le stock", async () => {
    const b = await un("produits rappelés");
    expect(b.titre).toBe("Rappels de produits");
    expect(b.texte).toBe("Aucun rappel officiel non traité ne correspond à vos produits.");
    const [rappel] = await db
      .insert(schema.productRecalls)
      .values({
        sourceId: 990_001,
        publishedAt: new Date("2026-12-20T08:00:00Z"),
        label: "Beurre fictif",
        brand: "Essai",
      })
      .returning({ id: schema.productRecalls.id });
    await openCorrectiveActionTx(db, {
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "rappel_produit",
      sourceId: rappel!.id,
      dedupKey: "rappel:gerant",
      title: "Rappel produit (concerné) : Beurre fictif",
      detail: "Fictif",
      detectedAt: new Date("2026-12-21T08:00:00Z"),
    });
    const c = await un("des rappels de produits en cours ?");
    expect(c.tableau!.lignes[0]!.slice(0, 3)).toEqual(["Beurre fictif", "Essai", "20/12/2026"]);
    expect((await poser("produits rappelés", B.ctx)).blocs[0]!.tableau).toBeUndefined();
  });
  it("compte un produit nommé, même sans le mot « vendu »", async () => {
    const b = await un("combien de cafés hier");
    expect(plat(b.texte)).toContain("5 vendus, 20,00 € HT");
  });
});

describe("bon sujet", () => {
  it.each([
    ["quel jour je devrais mettre plus de monde en salle", "planning_propose"],
    ["comment augmenter mon ticket moyen", "definition"],
    ["qu'est-ce que je dois déclarer ce mois-ci", "echeances"],
    ["dernière panne du four", "pannes"],
    ["clients qui ne sont pas venus hier", "reservations"],
  ])("%s", async (q, sujet) => {
    expect((await un(q)).sujet).toBe(sujet);
  });
  it("« quels frigos sont trop chauds » lit les températures, sans chercher un appareil nommé « chauds »", async () => {
    expect((await un("quels frigos sont trop chauds")).titre).toBe("Températures relevées");
  });
  it("la part d'une famille dans le CA porte sur cette famille", async () => {
    expect(JSON.stringify(await un("la part du café dans le ca"))).toMatch(/Ventes : café/);
  });
});

describe("limites dites", () => {
  it.each([
    ["est-ce qu'il me manque des factures", "Factures manquantes"],
    ["factures non rapprochées", "Rapprochement bancaire"],
    ["étiquettes à imprimer", "Étiquettes"],
    ["combien je dois à la banque", "Emprunts"],
    ["combien vaut mon restaurant", "Valeur du restaurant"],
    ["exporter les ventes", "Exporter des données"],
    ["quelle est la marge sur les boissons", "Marge d'une famille"],
    ["taux d'occupation", "Tables de la salle"],
  ])("%s", async (q, titre) => {
    expect((await un(q)).titre).toBe(titre);
  });
  it("ne confond pas une dette envers un fournisseur inconnu avec le total", async () => {
    expect((await un("combien je dois à metro")).texte).toBe(
      "Aucune facture à payer au nom de « metro » n'est connue.",
    );
    expect((await un("ma commande metro est partie ?")).texte).toContain("Je ne trouve pas de fournisseur « metro »");
  });
  it("donne le SMIC du jour et la règle des mineurs, avec leur date ou leur source", async () => {
    expect(plat((await un("c'est quoi le smic")).texte)).toContain("12,51 € brut par heure depuis le 01/12/2026");
    expect((await un("je peux faire travailler un mineur le soir")).texte).toContain("L3163-2");
  });
});
