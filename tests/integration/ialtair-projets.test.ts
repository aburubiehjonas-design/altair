/** IA.LTAIR : simulations, année en cours, budget et TVA des achats, remplaçant, pointages et repos d'une personne. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext, Permission } from "@/lib/auth/permissions";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createExpense, setDoubleCountDecision } from "@/lib/services/finance/expenses";
import { saveBudgets } from "@/lib/services/purchasing/purchase-budgets";
import { createShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { repondre } from "@/lib/services/steering/ialtair";
import type { Reponse } from "@/lib/ialtair/reponse";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string;
let vendre: (T: typeof A, e: string, jours: readonly string[]) => Promise<void>;

const poser = (q: string, ctx: AccessContext = A.ctx, avant: Reponse | null = null) =>
  repondre(ctx, q, vue, avant?.contexte ?? null, NOW);
const un = async (q: string, ctx: AccessContext = A.ctx) => (await poser(q, ctx)).blocs[0]!;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const seul = (permissions: Permission[]): AccessContext => ({
  ...A.ctx,
  role: "staff",
  permissions: new Set(permissions),
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Projets");
  B = await makeTenant("Voisin");
  const site = async (T: typeof A, name: string) =>
    (
      await createEstablishment(T.ctx, {
        companyId: (await createCompany(T.ctx, { legalName: `${name} SAS` })).id,
        name,
      })
    ).id;
  est = await site(A, "Chez Nino");
  estB = await site(B, "Le Voisin");
  const personne = async (T: typeof A, e: string, firstName: string, startDate: string) =>
    (
      await createEmployee(T.ctx, {
        establishmentId: e,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: { kind: "cdi", startDate, position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
      })
    ).id;
  const camille = await personne(A, est, "Camille", "2025-11-03");
  const yanis = await personne(A, est, "Yanis", "2026-12-01");
  await personne(B, estB, "Lou", "2025-11-03");
  const shift = (employeeId: string, date: string, startTime: string, endTime: string) =>
    createShift(A.ctx, { establishmentId: est, employeeId, date, startTime, endTime, breakMinutes: 0 });
  await shift(camille, "2026-12-22", "10:00", "15:00");
  await shift(camille, "2026-12-26", "10:00", "14:30");
  await shift(camille, "2026-12-26", "18:30", "22:30");
  await db.insert(schema.clockEvents).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    employeeId: yanis,
    day: "2026-12-24",
    kind: "in",
    at: new Date("2026-12-24T09:05:00+01:00"),
    source: "borne",
    status: "ok",
    createdBy: A.ctx.userId,
  });
  // 28 jours finis : du 26/11 au 23/12. Quatre jours de vente, 40 couverts, 1 000 € TTC : ticket moyen de 25 €.
  vendre = async (T: typeof A, e: string, jours: readonly string[]) => {
    const [batch] = await db
      .insert(schema.salesImportBatches)
      .values({
        organizationId: T.ctx.organizationId,
        establishmentId: e,
        source: "csv",
        fileName: "caisse.csv",
        fileSha256: `projets-${e}`,
        rowCount: jours.length,
        totalHt: "0",
        totalTtc: "0",
        periodFrom: jours[0]!,
        periodTo: jours.at(-1)!,
        status: "completed",
        importedBy: T.ctx.userId,
      })
      .returning({ id: schema.salesImportBatches.id });
    await db.insert(schema.salesEntries).values(
      jours.map((businessDate, i) => ({
        organizationId: T.ctx.organizationId,
        establishmentId: e,
        batchId: batch!.id,
        businessDate,
        ticketRef: `T${i}`,
        formatVersion: 2,
        product: "Steak",
        quantity: "10",
        amountHt: "200.00",
        vatRate: "0.2500",
        vatAmount: "50.00",
        amountTtc: "250.00",
        covers: 10,
        rowHash: `projets-${i}`,
      })),
    );
  };
  await vendre(A, est, ["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22"]);
  await vendre(B, estB, ["2026-12-02"]);
  const acheter = async (T: typeof A, e: string, name: string, numero: string, date: string, prix: string) => {
    const s = await createSupplier(T.ctx, { name });
    const id = typeof s === "string" ? s : (s as { id: string }).id;
    const facture = (invoiceNumber: string, invoiceDate: string, unitPriceHt: string) =>
      createInvoice(T.ctx, {
        establishmentId: e,
        supplierId: id,
        invoiceNumber,
        invoiceDate,
        lines: [
          {
            label: "Bavette",
            quantity: "10",
            unit: "kg",
            unitPriceHt,
            vatRate: "5,5",
            category: "food",
            trackPrice: true,
          },
        ] as never,
      });
    await facture(`${numero}-1`, "2026-08-10", "20");
    await facture(`${numero}-2`, date, prix);
  };
  await acheter(A, est, "Boucherie Fictive", "F", "2026-12-10", "15");
  await acheter(B, estB, "Grossiste du voisin", "V", "2026-12-10", "99");
});
afterAll(() => pool.end());

describe("simulations", () => {
  it("applique une hausse de prix aux ventes des 4 dernières semaines, et dit la baisse supportable", async () => {
    const b = await un("si j'augmente mes prix de 5 %");
    // 800 € HT × 5 %.
    expect(plat(b.texte)).toBe(
      "Avec des prix plus hauts de 5 % et les mêmes ventes, vous auriez fait 40,00 € HT de plus en 4 semaines.",
    );
    expect(plat(b.points!.join(" "))).toContain("plus de 4,8 % de vos ventes");
    expect(b.certitude).toBe("partielle");
    expect(plat((await un("si je baisse mes prix de 10%")).texte)).toContain("80,00 € HT de moins");
  });
  it("chiffre des couverts en plus, un ticket plus haut et un montant à atteindre", async () => {
    // 20 × 25 € par jour, sur 4 jours de vente.
    expect(plat((await un("si je vends 20 couverts de plus par jour")).texte)).toBe(
      "20 couverts de plus par jour font environ 500,00 € TTC de plus par jour, soit 2 000,00 € en 4 semaines.",
    );
    expect(plat((await un("si j'ai 8 clients de moins par semaine")).texte)).toContain(
      "200,00 € TTC de moins par semaine, soit 800,00 €",
    );
    expect(plat((await un("si mon ticket moyen augmente de 2 euros")).texte)).toContain("c'est 80,00 € TTC de plus");
    // 5 010 ÷ 25 = 200,4 : il faut le couvert entier au-dessus.
    expect(plat((await un("combien de couverts pour faire 5010 euros")).texte)).toContain("environ 201 couverts");
  });
  it("sans vente, ou sans le droit de les voir, ne simule rien", async () => {
    const C = await makeTenant("Vide");
    const co = (await createCompany(C.ctx, { legalName: "Vide SAS" })).id;
    await createEstablishment(C.ctx, { companyId: co, name: "Vide" });
    expect(await un("si je vends 20 couverts de plus par jour", C.ctx)).toMatchObject({
      certitude: "absente",
      chiffres: [],
    });
    expect((await un("si j'augmente mes prix de 5 %", seul(["team.view"]))).sujet).toBe("refus");
  });
});

describe("fin de période", () => {
  it("ajoute ce qui est déjà vendu à la prévision, et la compare à la période demandée", async () => {
    const D = await makeTenant("Douze");
    const co = (await createCompany(D.ctx, { legalName: "Douze SAS" })).id;
    const e = (await createEstablishment(D.ctx, { companyId: co, name: "Chez Douze" })).id;
    const jours: string[] = [];
    for (let t = Date.UTC(2025, 10, 20); t <= Date.UTC(2026, 11, 23); t += 86_400_000)
      jours.push(new Date(t).toISOString().slice(0, 10));
    await vendre(D, e, jours);
    const b = await un("estimation du ca de l'année", D.ctx);
    // 357 jours à 200 € HT, puis 8 jours prévus.
    expect(plat(b.texte)).toContain("71 400,00 € déjà faits");
    expect(b.portee).toBe("année 2026");
    expect(b.aSavoir!.join(" ")).toContain("Les ventes d'il y a un an sont incomplètes");
    const m = await un("est-ce que le mois sera meilleur que novembre", D.ctx);
    expect(plat(m.texte)).toContain("4 600,00 € déjà faits");
    expect(plat(m.points!.join(" "))).toContain("novembre 2026 : 6 000,00 € HT du 01/11/2026 au 30/11/2026");
  });
});

describe("ventes en retard", () => {
  it("estime les jours qui ne sont pas arrivés au lieu de finir le mois trop bas (C19-153)", async () => {
    const site = async (nom: string, fin: number) => {
      const T = await makeTenant(nom);
      const co = (await createCompany(T.ctx, { legalName: `${nom} SAS` })).id;
      const e = (await createEstablishment(T.ctx, { companyId: co, name: nom })).id;
      const jours: string[] = [];
      for (let t = Date.UTC(2025, 10, 20); t <= Date.UTC(2026, 11, fin); t += 86_400_000)
        jours.push(new Date(t).toISOString().slice(0, 10));
      await vendre(T, e, jours);
      return un("quel est mon chiffre d'affaires prévu ce mois-ci ?", T.ctx);
    };
    const [ajour, retard] = [await site("Ajour", 23), await site("Retard", 18)];
    // 31 jours à 200 € HT, que les ventes du 19 au 23 soient arrivées ou non.
    expect(plat(ajour.texte)).toContain("Environ 6 200,00 € HT");
    expect(ajour.points!.join(" ")).not.toContain("seulement");
    expect(plat(retard.texte)).toContain(
      "Environ 6 200,00 € HT à la fin de la période : 3 600,00 € déjà faits et 2 600,00 € prévus",
    );
    expect(plat(retard.points![0]!)).toBe(
      "Ventes reçues jusqu'au 18/12/2026 seulement : 1 000,00 € sont estimés pour les jours qui manquent.",
    );
  });
});

describe("résultat et salaires « prévus »", () => {
  it("dit que le montant s'arrête à aujourd'hui, et seulement si on demande une prévision (C19-155)", async () => {
    const debut = "Je ne prévois que le chiffre d'affaires. À ce jour : résultat estimé";
    expect((await un("quel est mon bénéfice prévu ce mois-ci ?")).texte).toContain(debut);
    expect((await un("quel est mon bénéfice ce mois-ci ?")).texte).not.toContain("Je ne prévois");
    // C19-168 : « sera », « à la fin de l'année », « je vais finir le mois ».
    for (const q of [
      "quel sera mon bénéfice à la fin de l'année ?",
      "est-ce que je vais finir le mois dans le vert ?",
      "combien je vais gagner ce mois-ci ?",
    ])
      expect((await un(q)).texte, q).toContain("Je ne prévois");
    expect((await un("quel était mon bénéfice prévu en novembre ?")).texte).not.toContain("Je ne prévois");
  });
});

describe("questions d'argent répondues à côté (C19-157 à C19-161)", () => {
  it("dit ce qu'il reste après impôt, avant le montant de l'impôt", async () => {
    const b = await un("combien il me reste après impôts en décembre ?");
    expect(b.titre).toBe("Bénéfice après impôt estimé");
    expect(b.texte).toContain("après impôt :");
    expect((await un("combien d'impôt en décembre ?")).titre).toBe("Impôt sur les bénéfices estimé");
  });
  it("une charge « par mois » se lit sur un mois entier, et les charges variables sans les salaires", async () => {
    expect((await un("combien me coûte le loyer par mois ?")).portee).toContain("novembre 2026");
    expect((await un("combien coûte mon équipe par mois ?")).portee).toContain("novembre 2026");
    expect((await un("combien coûte mon équipe ce mois-ci ?")).portee).toContain("décembre 2026");
    // C19-182 : une charge au mois sans période se lit sur le dernier mois entier.
    for (const q of ["combien je paie de loyer ?", "mon loyer a augmenté ?", "mes charges fixes"])
      expect((await un(q)).portee, q).toContain("novembre 2026");
    expect((await un("mon loyer ce mois-ci")).portee).toContain("décembre 2026");
    expect((await un("mes charges fixes ce mois-ci")).aSavoir?.join(" ")).toContain(
      "ne comptent que pour les jours passés",
    );
    // C19-167 : « par an » donnait le début du mois en cours.
    for (const q of ["combien je paie de loyer par an ?", "quel est mon bénéfice par an ?", "combien de CA par an ?"])
      expect((await un(q)).portee, q).toContain("du 1er décembre 2025 au 30 novembre 2026");
    expect((await un("mes charges annuelles")).portee).toContain("du 1er janvier au 23 décembre 2026");
    const b = await un("mes charges variables ce mois-ci");
    expect(b.titre).toBe("Charges variables");
    expect(b.tableau?.lignes.map((l) => l[0]).join(" ") ?? "").not.toContain("Salaires");
  });
  it("« par rapport à l'an dernier » garde le sujet, et « le lundi » prend tous les lundis (C19-184, C19-185)", async () => {
    const sujet = async (q: string) => (await un(q)).sujet;
    expect(await sujet("mes salaires de novembre par rapport à l'an dernier")).toBe("personnel");
    expect(await sujet("mon bénéfice de novembre comparé à l'an dernier")).toBe("resultat");
    expect(await sujet("mon CA de novembre par rapport à l'an dernier")).toBe("ca");
    // « Comparées » au féminin pluriel lisait novembre 2025 au lieu de novembre 2026.
    expect((await un("mes ventes de novembre comparées à l'année dernière")).portee).toContain("novembre 2026");
    const lundi = await un("est-ce que je suis rentable le lundi ?");
    expect(lundi.titre).toBe("Résultat moyen le lundi");
    expect(lundi.aSavoir?.join(" ")).toContain("huit dernières semaines");
    expect((await un("combien j'ai gagné lundi ?")).titre).not.toContain("moyen");
    expect(await sujet("combien me prennent les plateformes de livraison ?")).toBe("charges");
    expect(await sujet("quelles livraisons sont attendues ?")).toBe("livraisons");
  });
  it("envoie vers la bonne page : clients qui doivent, emprunts, abonnements", async () => {
    const vers = async (q: string) => (await un(q)).liens?.[0]?.href;
    expect(await vers("combien les clients me doivent ?")).toBe("/finance/factures/clients");
    expect(await vers("quel est mon capital restant dû ?")).toBe("/finance/comptable");
    expect(await vers("combien me coûtent mes abonnements ?")).toBe("/finance/abonnements");
  });
});

describe("dates", () => {
  it("lit « le 22 décembre de l'an dernier » un an plus tôt, et non il y a deux jours", async () => {
    expect((await un("mon ca du 22 décembre l'an dernier")).portee).toContain("22 décembre 2025");
    expect((await un("ca du 1er décembre au 15 décembre l'année dernière")).portee).toContain("décembre 2025");
    expect(plat((await un("mon ca du 22 décembre")).texte)).toContain("200,00 € HT");
  });
  it("« combien j'ai de CDI » compte les contrats, et « combien m'a coûté » cherche le fournisseur", async () => {
    expect((await un("combien j'ai de cdi")).texte).toContain("2");
    expect((await un("combien m'a coûté fictive cette année")).sujet).toBe("achats");
  });
});

describe("achats", () => {
  it("donne la TVA des factures d'achat, et non celle des ventes", async () => {
    const b = await un("combien de tva j'ai récupéré sur mes achats");
    // 150 € × 5,5 %.
    expect(plat(b.texte)).toBe("8,25 € de TVA sur 1 facture de fournisseurs.");
    expect((await un("combien de tva sur mes achats", seul(["sales.view"]))).sujet).toBe("refus");
  });
  it("sans budget, le dit ; avec un budget, compare la semaine", async () => {
    expect((await un("est-ce que je dépasse mon budget")).texte).toContain("Aucun budget d'achat n'est fixé");
    await saveBudgets(A.ctx, est, { cuisine: "500" });
    const b = await un("quel est mon budget achats");
    expect(plat(b.texte)).toBe("0,00 € HT engagés sur 500,00 €. Aucun budget dépassé.");
    expect(b.tableau!.lignes).toHaveLength(1);
  });
  it("dit les marchandises notées en charges quand aucune facture détaillée ne les porte (C19-166)", async () => {
    const charge = (category: "food" | "bank_fees", amountHt: string) =>
      createExpense(B.ctx, {
        establishmentId: estB,
        category,
        label: "Fictif",
        periodStart: "2026-10-01",
        periodEnd: "2026-10-31",
        amountHt,
        vatRate: "0",
        dataStatus: "real_unvalidated",
      });
    const food = await charge("food", "3100");
    await charge("bank_fees", "62");
    const b = await un("combien d'achats en octobre ?", B.ctx);
    expect(plat(b.texte)).toBe(
      "3 100,00 € HT de marchandises dans vos charges. Aucune facture d'achat détaillée dans ALTAIR sur cette période.",
    );
    expect(b.certitude).toBe("partielle");
    expect(b.liens![0]!.href).toContain("/finance/charges");
    // Sans le droit de voir la finance, le montant des charges ne sort pas.
    const sans = await un("combien d'achats en octobre ?", {
      ...B.ctx,
      role: "staff",
      permissions: new Set<Permission>(["purchases.view"]),
    });
    expect(sans.texte).toBe("Aucune facture d'achat sur cette période.");
    // « Viande » : le total alimentaire des charges, sans prétendre l'isoler (CA15-30).
    const v = await un("combien j'ai acheté de viande en octobre", B.ctx);
    expect(plat(v.texte)).toBe(
      "3 100,00 € HT d'achats alimentaires dans vos charges. Aucune facture détaillée dans ALTAIR sur cette période : je ne peux pas isoler « viande ».",
    );
    // Une facture détaillée en plus d'une charge gardée : les deux montants sont dits.
    const s = (await createSupplier(B.ctx, { name: "Maraîcher Fictif" })).id;
    await createInvoice(B.ctx, {
      establishmentId: estB,
      supplierId: s,
      invoiceNumber: "OCT1",
      invoiceDate: "2026-10-12",
      lines: [
        { label: "Tomates", quantity: "10", unit: "kg", unitPriceHt: "10", vatRate: "5,5", category: "food" },
      ] as never,
    });
    await setDoubleCountDecision(B.ctx, { id: food.id, decision: "keep" });
    const deux = await un("combien d'achats en octobre ?", B.ctx);
    expect(plat(deux.texte)).toContain("100,00 € HT d'achats en 1 facture");
    expect(plat(deux.points!.join(" "))).toMatch(/Vos charges comptent 3 [12]00,00 € HT de marchandises/);
    // C19-165 : la charge est donnée à part, la réponse ne dit plus qu'elle ne sait pas l'isoler.
    const frais = await un("combien de frais bancaires en octobre ?", B.ctx);
    expect(plat(frais.texte)).toContain("62,00 € HT");
    expect(frais.texte).not.toContain("je ne sais pas isoler");
  });
  it("trouve le produit qui a baissé, la boucherie sous le nom du boucher, et la liste des fournisseurs", async () => {
    const b = await un("quels produits ont baissé");
    expect(b.titre).toBe("Baisses de prix fournisseurs");
    expect(b.texte).toContain("Bavette, −25 %");
    expect((await un("combien j'ai dépensé chez le boucher en décembre")).titre).toContain("Boucherie Fictive");
    const l = await un("liste mes fournisseurs");
    expect(l.texte).toBe("1 fournisseur dans votre liste.");
    expect(l.points).toEqual(["Boucherie Fictive"]);
  });
});

describe("une personne", () => {
  it("dit si elle a pointé, puis garde la question pour la suivante", async () => {
    const r = await poser("est-ce que yanis a pointé ce matin");
    expect(r.blocs[0]!.texte).toBe("Oui, Yanis Fictif a pointé son arrivée à 09:05.");
    const c = (await poser("et camille ?", A.ctx, r)).blocs[0]!;
    expect(c.titre).toBe("Pointages : Camille Fictif");
    expect(c.texte).toContain("Aucun pointage");
    expect((await un("est-ce que yanis a pointé ce matin", seul(["team.view"]))).sujet).toBe("refus");
  });
  it("compte ses jours sans horaire, et ne compte rien quand le planning est vide", async () => {
    expect((await un("combien de jours de repos a camille cette semaine")).texte).toBe(
      "Camille Fictif : 5 jours sans horaire.",
    );
    expect(await un("combien de jours de repos a camille la semaine prochaine")).toMatchObject({
      certitude: "absente",
    });
    // La règle du droit du travail reste la réponse quand personne n'est nommé.
    expect((await un("combien de jours de repos par semaine")).titre).toBe("Repos de la semaine");
  });
  it("propose un remplaçant pour le service demandé, sans rien écrire", async () => {
    const b = await un("qui peut remplacer camille samedi soir");
    expect(b.texte).toBe(
      "Le samedi 26/12/2026, de 18:30 à 22:30 : Yanis Fictif est le choix le plus simple, sans alerte au planning.",
    );
    expect(JSON.stringify(b)).not.toContain("Lou");
    const shifts = await db.select().from(schema.shifts);
    expect(shifts).toHaveLength(3);
    expect((await un("qui peut remplacer le chef")).texte).toContain("Dites-moi qui remplacer");
    expect((await un("qui peut remplacer camille samedi", seul(["team.view"]))).sujet).toBe("refus");
  });
  it("dit qui vient d'arriver, et ne prend pas la règle pour les heures d'une personne", async () => {
    expect((await un("qui est nouveau dans l'équipe")).texte).toContain("Yanis Fictif, le 01/12/2026");
    expect((await un("combien d'heures travaille camille par semaine")).titre).toBe("Heures de travail");
  });
});

describe("bon sujet, ou limite dite", () => {
  it.each([
    ["c'est férié demain ?", "Oui, le vendredi 25/12/2026 est férié : Noël."],
    ["lundi c'est férié ?", "Non, le lundi 28/12/2026 n'est pas férié."],
  ])("%s", async (q, texte) => expect((await un(q)).texte).toBe(texte));
  it.each([
    ["est-ce que je dois fermer le 1er janvier", "Ouvrir un jour férié"],
    ["combien payer un extra le jour de noël", "Jour férié travaillé"],
    ["majoration dimanche", "Travail le dimanche"],
    ["est-ce que la caisse est juste", "Compte de la caisse"],
    ["qui a son anniversaire ce mois-ci", "Anniversaires"],
    ["numéro de téléphone de mon fournisseur de viande", "Coordonnées d'un fournisseur"],
    ["y a t il un match ce soir", "Matchs"],
    ["comment faire une dpae", "DPAE"],
    ["quels documents pour embaucher", "Embaucher quelqu'un"],
    ["si j'embauche un serveur", "Simuler une embauche"],
    ["si j'augmente le café de 20 centimes", "Changer un prix : café"],
    ["si j'augmente mes prix de 2 euros", "Changer un prix"],
    ["quels sont mes concurrents", "Concurrents"],
    ["qui a fait le relevé de température", "Qui a fait le contrôle"],
    ["le salaire minimum en cuisine", "SMIC"],
    ["combien je peux dépenser en achats cette semaine", "Budget d'achats de la semaine"],
    ["est-ce que je peux me verser un salaire", "Votre rémunération"],
    ["combien de factures pas encore validées", "Factures à valider"],
    ["qu'est-ce qui périme bientôt", "Produits entamés et préparations"],
    ["combien me coûte un salarié en moyenne", "Coût moyen d'un salarié"],
    ["mes charges ont-elles augmenté ce mois-ci", "Charges qui augmentent"],
    ["combien d'argent dehors chez mes clients", "Factures de vos clients"],
    ["combien coûte un jour d'ouverture", "Seuil de rentabilité"],
    ["combien coûte un serveur par mois", "Coût moyen d'un salarié"],
    ["à partir de quel chiffre d'affaires je gagne de l'argent", "Seuil de rentabilité"],
    ["combien de temps je peux tenir sans vendre", "Trésorerie"],
    ["combien d'heures sup à payer", "Heures supplémentaires"],
    ["combien de personnes travaillent samedi midi", "Qui travaille"],
    ["combien de tva sur mes ventes", "TVA des ventes"],
    ["le prix du beurre a augmenté ?", "Prix d'un produit"],
  ])("%s : %s", async (q, titre) => expect((await un(q)).titre).toBe(titre));
});
