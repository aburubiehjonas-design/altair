/** v0.907 : IA.LTAIR répond avec les chiffres des modules, dans les droits de chacun, et garde un historique privé. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext, Permission } from "@/lib/auth/permissions";
import { INTENTIONS, type IntentionId } from "@/lib/ialtair/intentions";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { exportMyAccount } from "@/lib/services/account/my-account";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { runRetention } from "@/lib/services/compliance/retention";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { PAR_MINUTE } from "@/lib/services/steering/ialtair-base";
import {
  demander,
  lireConversation,
  listerConversations,
  supprimerConversation,
} from "@/lib/services/steering/ialtair-conversations";
import { exemples, sujetPermis } from "@/lib/services/steering/ialtair-exemples";
import { repondre } from "@/lib/services/steering/ialtair";
import { separerComparaison, trouverSite } from "@/lib/services/steering/ialtair-sites";
import { valeur, type Reponse } from "@/lib/ialtair/reponse";
import { addDaysIso } from "@/lib/reports/period";
import { makeTenant, resetTestDatabase } from "./helpers";

const assistance = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/services/core/assistance-guard", async (original) => ({
  ...(await original<object>()),
  inAssistance: () => assistance.on,
}));

const TOUS = PACKS.map((p) => p.code);
const NOW = new Date("2026-12-23T11:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let bistrot: string, comptoir: string;
let vue: { view: ReturnType<typeof viewOf>; isDemo: boolean };

async function vendre(est: string, from: string, jours: number, ht: string) {
  const dates = Array.from({ length: jours }, (_, i) => addDaysIso(from, i));
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "csv",
      fileName: `${est}-${from}.csv`,
      fileSha256: `${est}-${from}`,
      rowCount: jours,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: from,
      periodTo: dates.at(-1)!,
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    dates.map((d) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      batchId: batch!.id,
      businessDate: d,
      ticketRef: d,
      amountHt: ht,
      vatRate: "0.1000",
      vatAmount: "0.00",
      amountTtc: ht,
      covers: 40,
      rowHash: `${est}-${d}`,
    })),
  );
}
/** Une journée de septembre détaillée comme une vraie caisse : produit, famille, service, table. */
async function vendreDetail() {
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: bistrot,
      source: "csv",
      fileName: "detail.csv",
      fileSha256: "detail",
      rowCount: 6,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2026-09-15",
      periodTo: "2026-09-15",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  const lignes = [
    ["Côtes du Rhône", "Vins", "4", "80.00", "soir", "Terrasse 2"],
    ["Verre de vin blanc", "Vins", "2", "10.00", "midi", "Salle 1"],
    ["Salade vinaigrette", "Entrées", "3", "30.00", "midi", "Salle 1"],
    ["Côte de bœuf", "Plats", "1", "60.00", "soir", "Terrasse 2"],
    ["Tarte au citron", "Desserts", "5", "20.00", "soir", "Salle 1"],
    ["Café du menu", "Cafés", "7", "0.00", "midi", "Salle 1"],
  ] as const;
  await db.insert(schema.salesEntries).values(
    lignes.map(([product, category, quantity, ht, service, tableLabel], i) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: bistrot,
      batchId: batch!.id,
      businessDate: "2026-09-15",
      ticketRef: `D${i}`,
      formatVersion: 2,
      product,
      category,
      quantity,
      service,
      tableLabel,
      channel: product === "Tarte au citron" ? "emporter" : "sur_place",
      paymentMethod:
        product === "Côte de bœuf" ? "Mixte" : i === 0 || product === "Salade vinaigrette" ? "CB" : "Espèces",
      amountHt: ht,
      vatRate: "0.1000",
      vatAmount: "0.00",
      amountTtc: ht,
      covers: 1,
      rowHash: `detail-${i}`,
    })),
  );
}
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const seul = (permissions: Permission[]): AccessContext => ({
  ...A.ctx,
  role: "staff",
  permissions: new Set(permissions),
});
const poser = (q: string, ctx: AccessContext = A.ctx, avant: Reponse["contexte"] = null) =>
  repondre(ctx, q, vue, avant, NOW);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Assistant");
  B = await makeTenant("Voisin");
  vue = { view: viewOf({ modulePacks: TOUS }), isDemo: false };
  const companyId = (await createCompany(A.ctx, { legalName: "Assistant SAS" })).id;
  bistrot = (await createEstablishment(A.ctx, { companyId, name: "Le Bistrot Rouge" })).id;
  comptoir = (await createEstablishment(A.ctx, { companyId, name: "Comptoir Vert" })).id;
  await vendre(bistrot, "2026-11-01", 52, "1000.00"); // jusqu'au 22/12
  await vendre(comptoir, "2026-11-01", 52, "500.00");
  await vendreDetail();
  const fournisseur = (await createSupplier(A.ctx, { name: "Maraîcher Fictif" })).id;
  await createInvoice(A.ctx, {
    establishmentId: bistrot,
    supplierId: fournisseur,
    invoiceNumber: "F-1",
    invoiceDate: "2026-11-10",
    lines: [
      { label: "Tomates", quantity: "100", unit: "kg", unitPriceHt: "3", vatRate: "5.5", category: "food" } as never,
    ],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("exactitude", () => {
  it("le CA répondu est celui du module, période et établissement dits", async () => {
    const r = await poser("combien avons-nous fait hier ?");
    const b = r.blocs[0]!;
    expect(b.sujet).toBe("ca");
    expect(b.chiffres![0]!.figure.value).toBe("1500.00");
    expect(plat(b.texte)).toContain("1 500,00 €");
    expect(b.portee).toBe("mardi 22 décembre 2026 · tous les établissements");
    expect(b.sources!.length).toBeGreaterThan(0);

    const un = (await poser("CA du Bistrot Rouge en novembre")).blocs[0]!;
    expect(un.chiffres![0]!.figure.value).toBe("30000.00");
    expect(un.portee).toContain("Le Bistrot Rouge");
  });

  it("le résultat répondu est exactement celui de la page Résultat", async () => {
    const r = (await poser("quel est mon résultat de novembre")).blocs[0]!;
    const page = await getOperatingResult(A.ctx, [bistrot, comptoir], { from: "2026-11-01", to: "2026-11-30" });
    const f = r.chiffres!.find((c) => c.figure.key === page.operatingResult.key)!.figure;
    expect(f.value).toBe(page.operatingResult.value);
    expect(r.texte).toContain(valeur(page.operatingResult));
    // Une seule facture de 300 € pour 45 000 € de ventes : le chiffre est donné, mais jamais comme sûr.
    expect(r.certitude).toBe("partielle");
    expect(r.aSavoir!.join(" ")).toMatch(/factures d'achat|charges manquent/);
  });

  it("achats de la période, et « aucune facture » plutôt que zéro", async () => {
    expect(plat((await poser("combien j'ai acheté en novembre")).blocs[0]!.texte)).toContain("300,00 €");
    const vide = (await poser("combien j'ai acheté en octobre")).blocs[0]!;
    expect(vide).toMatchObject({ certitude: "absente", texte: "Aucune facture d'achat sur cette période." });
  });

  it("« et la semaine dernière ? » garde le sujet et l'établissement", async () => {
    const un = await poser("CA du Bistrot Rouge hier");
    const deux = await poser("et la semaine dernière ?", A.ctx, un.contexte);
    expect(deux.blocs[0]!.sujet).toBe("ca");
    expect(deux.blocs[0]!.chiffres![0]!.figure.value).toBe("7000.00");
    const tous = await poser("et pour tous les établissements ?", A.ctx, deux.contexte);
    expect(tous.blocs[0]!.chiffres![0]!.figure.value).toBe("10500.00");
  });

  it("mon ticket moyen est un chiffre, le ticket moyen une explication", async () => {
    expect((await poser("c'est quoi mon ticket moyen")).blocs[0]!.sujet).toBe("couverts");
    expect((await poser("c'est quoi le ticket moyen")).blocs[0]!.sujet).toBe("definition");
  });

  it("le CA moyen par jour, et le meilleur mois sans classer celui qui n'est pas fini", async () => {
    expect(plat((await poser("CA moyen par jour en novembre")).blocs[0]!.texte)).toMatch(
      /^1 500,00 € HT en moyenne par jour de vente \(30 jours\)\. En tout : 45 000,00 €/,
    );
    const mois = (await poser("quel est mon meilleur mois de l'année")).blocs[0]!;
    // Les ventes commencent le 15 septembre, avec un seul jour : ce mois n'est pas « le plus faible » (C19-107).
    expect(plat(mois.texte)).toBe("Il n'y a pas assez de mois terminés pour les comparer.");
    expect(mois.aSavoir!.join(" ")).toContain("Vos ventes commencent le 15/09/2026");
    expect(mois.tableau!.lignes.map((l) => l[0])).toEqual([
      "septembre 2026",
      "novembre 2026",
      "décembre 2026 (en cours)",
    ]);
  });

  it("ouvrir un jour : ce jour comparé aux autres, et non sa dernière vente", async () => {
    const b = (await poser("le lundi vaut-il le coup d'ouvrir")).blocs[0]!;
    expect(plat(b.texte)).toMatch(/^Le lundi, vous faites 1 500,00 € HT en moyenne : c'est votre jour n° \d sur 7\./);
    expect(b.certitude).toBe("partielle");
    expect(b.aSavoir!.join(" ")).toMatch(/pas le bénéfice/);
  });

  it("le soir par rapport au midi donne les deux montants", async () => {
    const b = (await poser("combien je fais le soir par rapport au midi en septembre")).blocs[0]!;
    expect(plat(b.texte)).toBe("Midi : 40,00 € HT. Soir : 160,00 € HT. Le soir fait 120,00 € de plus.");
  });

  it("les ventes jour par jour, et le coût d'un couvert", async () => {
    const b = (await poser("montre-moi les ventes de novembre jour par jour")).blocs[0]!;
    expect(b.titre).toBe("Ventes jour par jour");
    expect(b.tableau!.lignes).toHaveLength(30);
    expect(plat(b.tableau!.lignes[0]![1]!)).toBe("1 500,00 €");
    const c = (await poser("combien me coûte un couvert en novembre")).blocs[0]!;
    expect(c.sujet).toBe("charges");
    expect(plat(c.texte)).toMatch(
      /^Chiffre trop beau, des achats manquent\. Un couvert vous coûte environ [\d,]+ € HT, toutes charges comprises, pour 2 400 couverts\./,
    );
    expect(c.certitude).toBe("partielle");
  });

  it("les jours fériés d'un mois, et les limites dites plutôt qu'un chiffre voisin", async () => {
    const b = (await poser("combien de jours fériés en mai")).blocs[0]!;
    expect(b.texte).toBe("4 jours fériés (mai 2027).");
    for (const [q, titre] of [
      ["combien de repas du personnel", "Repas du personnel"],
      ["quels produits je n'ai pas vendus ce mois-ci", "Produits non vendus"],
      ["est-ce que j'ai été payé par mes clients", "Factures de vos clients"],
    ])
      expect((await poser(q!)).blocs[0]!, q).toMatchObject({ titre, certitude: "absente" });
  });

  it("peut-on embaucher : le poids des salaires", async () => {
    expect((await poser("est-ce que je peux embaucher quelqu'un")).blocs[0]!.sujet).toBe("personnel");
  });

  it("deux périodes dans une question donnent deux réponses", async () => {
    const r = await poser("le CA du 20 novembre et du 21 décembre");
    expect(r.blocs.map((b) => b.portee!.split(" · ")[0])).toEqual([
      "vendredi 20 novembre 2026",
      "lundi 21 décembre 2026",
    ]);
    expect((await poser("CA entre le 3 et le 5 décembre")).blocs).toHaveLength(1);
    expect((await poser("CA et masse salariale de novembre")).blocs.map((b) => b.sujet)).toEqual(["ca", "personnel"]);
  });

  it("une charge nommée mais inconnue est dite inconnue, jamais à zéro", async () => {
    const b = (await poser("combien je paie de loyer en novembre")).blocs[0]!;
    expect(b.texte).toMatch(/^Aucune charge « loyer » n'est connue sur cette période\. Toutes charges : /);
    expect(b.certitude).toBe("partielle");
  });

  it("comparaison écrite dans la question", async () => {
    const r = (await poser("CA de novembre par rapport au 1er au 15 novembre")).blocs[0]!;
    expect(r.chiffres![0]!.avant!.value).toBe("22500.00");
  });

  it("chaque question proposée obtient une réponse, sans aucun calcul en échec", async () => {
    for (const i of INTENTIONS)
      for (const q of i.exemples) {
        const r = await poser(q);
        expect(
          r.blocs.map((b) => b.sujet),
          q,
        ).toContain(i.id);
        expect(
          r.blocs.some((b) => b.sujet === "erreur"),
          q,
        ).toBe(false);
        for (const b of r.blocs) expect(b.texte, q).not.toMatch(/undefined|NaN|null|\[object/);
      }
  });

  it("un compte neuf, sans aucune donnée, n'invente rien", async () => {
    const co = (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id;
    await createEstablishment(B.ctx, { companyId: co, name: "Voisin" });
    for (const q of ["CA d'hier", "masse salariale du mois", "résultat de novembre", "compte rendu du mois dernier"]) {
      const b = (await poser(q, B.ctx)).blocs[0]!;
      expect(b.certitude, q).toBe("absente");
      expect(
        (b.chiffres ?? []).every((c) => c.figure.value !== "0.00"),
        q,
      ).toBe(true);
    }
    expect((await poser("comment améliorer ma rentabilité", B.ctx)).blocs[0]!.certitude).toBe("absente");
  });

  it("dit qu'il n'a pas compris, et n'exécute jamais une action", async () => {
    expect((await poser("raconte moi une blague")).blocs[0]!.sujet).toBe("incompris");
    const avant = await db.select({ n: sql<number>`count(*)::int` }).from(schema.purchaseInvoices);
    const page = { href: "/achats/factures", label: "Factures" };
    const r = (await repondre(A.ctx, "supprime la facture F-1", { ...vue, chercherPages: () => [page] }, null, NOW))
      .blocs[0]!;
    expect(r.sujet).toBe("action");
    expect(r.liens).toEqual([page]);
    expect(await db.select({ n: sql<number>`count(*)::int` }).from(schema.purchaseInvoices)).toEqual(avant);
  });
});

describe("contre-audit du 23/12/2026 : jamais un total à la place de ce qui est demandé", () => {
  const LE = "le 15 septembre 2026";
  const ca = async (q: string) => (await poser(q)).blocs[0]!;

  it("un produit, une famille, un endroit ou un service : seules leurs ventes sont comptées", async () => {
    for (const [q, ht] of [
      [`combien de vin ai-je vendu ${LE}`, "90.00"],
      [`CA des desserts ${LE}`, "20.00"],
      [`CA de la terrasse ${LE}`, "140.00"],
      [`CA du soir ${LE}`, "160.00"],
      [`on a fait combien ${LE} au midi`, "40.00"],
    ] as const) {
      const b = await ca(q);
      expect(b.chiffres?.[0]?.figure.value, q).toBe(ht);
      expect(b.certitude, q).toBe(q.includes("terrasse") ? "partielle" : "sure");
    }
    expect((await ca(`combien de vin ai-je vendu ${LE}`)).texte).toMatch(/^6 vendus/);
    // Trouvé par le nom du produit seulement : un autre nom échapperait au compte, la réponse le dit.
    const cote = await ca(`combien de côtes de bœuf vendues ${LE}`);
    expect(cote).toMatchObject({ certitude: "partielle" });
    expect(cote.chiffres![0]!.figure.value).toBe("60.00");
    const deux = (await poser(`on a vendu plus de vin ou de desserts ${LE}`)).blocs;
    expect(deux.map((b) => b.chiffres?.[0]?.figure.value)).toEqual(["90.00", "20.00"]);
  });

  it("ce qui n'est pas dans les ventes est dit, sans chiffre présenté comme la réponse", async () => {
    const b = await ca("CA des sushis en novembre");
    expect(b).toMatchObject({ certitude: "absente", chiffres: [] });
    expect(plat(b.points!.join(" "))).toContain("Toutes ventes confondues : 45 000,00 €");
    // Les couverts ne se séparent pas par endroit : le total est donné comme un total.
    const c = await ca("couverts en terrasse en novembre");
    expect(c.certitude).toBe("partielle");
    expect(c.texte).toContain("je ne sais pas isoler « terrasse »");
  });

  it("des quantités vendues à 0 € ne donnent jamais un CA nul présenté comme sûr", async () => {
    const b = await ca(`CA des cafés ${LE}`);
    expect(b.certitude).toBe("partielle");
    expect(b.aSavoir!.join(" ")).toContain("à 0 € dans la caisse");
  });

  it("un moyen de paiement ou un canal nommé reçoit son montant, jamais celui du plus utilisé", async () => {
    const carte = await ca(`CA en carte bancaire ${LE}`);
    expect(plat(carte.texte)).toContain("110,00 € TTC en carte bancaire");
    expect(carte.certitude).toBe("partielle");
    expect(plat(carte.aSavoir!.join(" "))).toContain("60,00 € sont notés « Mixte »");
    expect(await ca(`combien en chèque ${LE}`)).toMatchObject({ certitude: "absente" });
    expect(plat((await ca(`ventes à emporter ${LE}`)).texte)).toMatch(/^À emporter : 20,00 € HT/);
    expect(await ca(`livraisons deliveroo ${LE}`)).toMatchObject({ certitude: "absente" });
  });

  it("une condition inconnue est écrite dans la réponse", async () => {
    for (const [q, mot] of [
      ["CA des clients japonais en novembre", "japonais"],
      ["CA de novembre avec les travaux", "travaux"],
    ] as const) {
      const b = await ca(q);
      expect(b.certitude, q).toBe("partielle");
      expect(b.texte, q).toContain(`« ${mot} »`);
    }
    expect((await ca("combien d'heures supplémentaires a fait Alex")).texte).toMatch(
      /^Je ne trouve personne du nom de « Alex »/,
    );
    expect((await ca("température du frigo")).aSavoir!.join(" ")).toContain("pas la température en direct");
  });

  it("le salaire d'une personne n'est ni donné, ni remplacé par un autre chiffre", async () => {
    for (const q of [
      "combien gagne mon serveur",
      "combien gagne Alex Démo",
      "salaire de Maël Essai",
      "Karim gagne combien",
    ]) {
      const b = await ca(q);
      expect(b.titre, q).toBe("Salaire d'une personne");
      expect(JSON.stringify(b), q).not.toMatch(/\d €/);
    }
    expect((await ca("combien gagne le restaurant en novembre")).sujet).toBe("resultat");
    expect((await ca("salaires de décembre")).sujet).toBe("personnel");
  });

  it("une date impossible est signalée, sans chiffre", async () => {
    for (const q of ["CA du 31 février", "CA du 31/04", "ventes du 10 au 5 décembre", "CA du 31 au 30 novembre"]) {
      const b = await ca(q);
      expect(b.titre, q).toBe("Date à vérifier");
      expect(b.chiffres, q).toBeUndefined();
    }
  });

  it("impôts, dette d'un fournisseur et droits à congés ont leur propre réponse", async () => {
    expect((await ca("combien vais-je payer d'impôts")).titre).toBe("Impôt sur les bénéfices estimé");
    expect((await ca("combien me doit mon fournisseur")).sujet).toBe("avoirs");
    expect((await ca("combien de jours de congés payés par mois")).texte).toContain("2,5 jours ouvrables");
  });
});

describe("équipe et HACCP : seulement ce qui est demandé", () => {
  it("« samedi soir » ne montre pas les horaires du midi, « en cuisine » pas ceux de la salle", async () => {
    const horaire = (team: string, startTime: string, endTime: string) => ({
      organizationId: A.ctx.organizationId,
      createdBy: A.ctx.userId!,
      establishmentId: bistrot,
      date: "2026-12-26",
      team,
      startTime,
      endTime,
    });
    await db
      .insert(schema.shifts)
      .values([
        horaire("Salle", "10:00", "14:30"),
        horaire("Salle", "18:00", "00:30"),
        horaire("Cuisine", "17:00", "23:00"),
      ]);
    const heures = async (q: string) => {
      const b = (await poser(q)).blocs[0]!;
      expect(b.sujet, q).toBe("equipe_jour");
      return (b.tableau?.lignes ?? []).map((l) => l[2]);
    };
    expect(await heures("qui travaille samedi soir ?")).toEqual(["17:00 à 23:00", "18:00 à 00:30"]);
    expect(await heures("qui travaille samedi midi ?")).toEqual(["10:00 à 14:30"]);
    expect(await heures("qui est en cuisine samedi soir ?")).toEqual(["17:00 à 23:00"]);
    expect(await heures("qui travaille samedi ?")).toHaveLength(3);
    // C19-118 : une personne en congé garde son horaire au planning, elle ne travaille pas pour autant.
    const [conge] = await db
      .insert(schema.employees)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: bistrot,
        registryNumber: 9001,
        team: "Salle",
        firstName: "Zoé",
        birthName: "Congé",
        lastName: "Congé",
      })
      .returning({ id: schema.employees.id });
    const [garde] = await db
      .insert(schema.shifts)
      .values({ ...horaire("Salle", "11:00", "15:00"), employeeId: conge!.id })
      .returning({ id: schema.shifts.id });
    expect(await heures("qui travaille samedi ?")).toHaveLength(4);
    await db.insert(schema.planningAbsences).values({
      organizationId: A.ctx.organizationId,
      employeeId: conge!.id,
      date: "2026-12-26",
      kind: "conge_paye",
      part: "journee",
      createdBy: A.ctx.userId!,
    });
    expect(await heures("qui travaille samedi ?")).toHaveLength(3);
    await db.delete(schema.planningAbsences).where(eq(schema.planningAbsences.employeeId, conge!.id));
    await db.delete(schema.shifts).where(eq(schema.shifts.id, garde!.id));
    await db.delete(schema.employees).where(eq(schema.employees.id, conge!.id));
    expect((await poser("qui travaille samedi matin en cuisine")).blocs[0]!.texte).toBe(
      "Aucun horaire prévu (matin, cuisine). Sur toute la journée : 3 horaires.",
    );
  });
  it("« à faire en HACCP » : le module nommé seul, pas la liste générale", async () => {
    for (const q of ["Que reste-t-il à faire en HACCP ?", "Que reste-t-il à faire en HACCP aujourd'hui ?"])
      expect(
        (await poser(q)).blocs.map((b) => b.sujet),
        q,
      ).toEqual(["haccp"]);
    expect((await poser("que reste-t-il à faire aujourd'hui")).blocs.map((b) => b.sujet)).toEqual(["a_faire"]);
  });
});

describe("droits et isolation", () => {
  it("question incertaine : les sujets proches sont proposés, sauf ceux que la personne ne peut pas voir", async () => {
    const exemple = (id: IntentionId) => INTENTIONS.find((i) => i.id === id)!.exemples[0]!;
    const q = "quel souci de poubelle et de contrat";
    expect((await poser(q)).suites).toContain(exemple("stock"));
    expect((await poser(q, seul(["sales.view"]))).suites).not.toContain(exemple("stock"));
  });
  it("un sujet interdit est refusé sans aucun chiffre", async () => {
    const caisse = seul(["sales.view"]);
    expect((await poser("CA d'hier", caisse)).blocs[0]!.chiffres![0]!.figure.value).toBe("1500.00");
    for (const q of [
      "masse salariale du mois",
      "résultat du mois",
      "solde en banque",
      "combien j'ai acheté",
      "compte rendu",
      "qui travaille demain",
    ]) {
      const r = await poser(q, caisse);
      expect(
        r.blocs.map((b) => b.sujet),
        q,
      ).toEqual(["refus"]);
      expect(JSON.stringify(r.blocs), q).not.toMatch(/\d €/);
    }
    expect(exemples(caisse, vue.view, 30).every((e) => /vent|CA|fait|couvert|ticket|faire/i.test(e.question))).toBe(
      true,
    );
  });

  it("dans une application, les exemples de son module viennent d'abord, sans ouvrir de droit", () => {
    const tous = exemples(A.ctx, vue.view, 30);
    const haccp = exemples(A.ctx, vue.view, 30, "haccp");
    expect(haccp[0]).toEqual(tous.find((e) => /hygiène|HACCP|relev/i.test(e.sujet + e.question)));
    // L'appli HACCP ajoute les questions de ses registres (tour 136) ; aucun sujet permis n'est perdu.
    expect(haccp).toEqual(expect.arrayContaining(tous));
    expect(haccp.length).toBe(tous.length + 7);
    const caisse = seul(["sales.view"]);
    expect(exemples(caisse, vue.view, 30, "haccp").length).toBe(exemples(caisse, vue.view, 30).length);
  });

  it("un responsable limité à un établissement ne voit que le sien", async () => {
    const chef: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [comptoir] };
    const r = (await poser("CA d'hier", chef)).blocs[0]!;
    expect(r.chiffres![0]!.figure.value).toBe("500.00");
    expect(JSON.stringify(r)).not.toContain("Bistrot Rouge");
    expect((await poser("CA du Bistrot Rouge hier", chef)).blocs[0]!.chiffres![0]!.figure.value).toBe("500.00");
  });

  it("module fermé : dit, sans chiffre", async () => {
    const rh = viewOf({ modulePacks: ["rh"] });
    expect(sujetPermis(A.ctx, rh, "resultat")).toBe("module");
    const r = await repondre(A.ctx, "résultat du mois", { view: rh, isDemo: false }, null, NOW);
    expect(r.blocs[0]!.sujet).toBe("module");
  });

  it("sans aucun droit de lecture, la porte est fermée", async () => {
    await expect(demander(seul([]), { question: "CA d'hier" }, vue, NOW)).rejects.toThrow();
    await expect(listerConversations(seul([]))).rejects.toThrow();
  });
});

describe("historique", () => {
  it("privé : ni un collègue, ni un autre restaurant ne le lit, ne le continue ou ne l'efface", async () => {
    const { conversationId } = await demander(A.ctx, { question: "CA d'hier" }, vue, NOW);
    const suite = await demander(A.ctx, { question: "et la semaine dernière ?", conversationId }, vue, NOW);
    expect(suite.conversationId).toBe(conversationId);
    const c = await lireConversation(A.ctx, conversationId, vue.view);
    expect(c.messages.map((m) => m.auteur)).toEqual(["personne", "ialtair", "personne", "ialtair"]);
    expect(c.messages[3]!.reponse!.blocs[0]!.chiffres![0]!.figure.value).toBe("10500.00");
    for (const intrus of [B.ctx, { ...A.ctx, userId: B.ctx.userId }]) {
      expect((await listerConversations(intrus)).map((x) => x.id)).not.toContain(conversationId);
      await expect(lireConversation(intrus, conversationId, vue.view)).rejects.toThrow(/introuvable/);
      await expect(demander(intrus, { question: "CA", conversationId }, vue, NOW)).rejects.toThrow(/introuvable/);
      await expect(supprimerConversation(intrus, conversationId)).rejects.toThrow(/introuvable/);
    }
    await expect(lireConversation(A.ctx, "pas-un-identifiant", vue.view)).rejects.toThrow(/introuvable/);
  });

  it("assistance ALTAIR : les conversations de la personne restent privées, celles de l'assistance se suivent", async () => {
    const prive = (await demander(A.ctx, { question: "CA d'hier" }, vue, NOW)).conversationId;
    assistance.on = true;
    try {
      const aide = (await demander(A.ctx, { question: "CA de la semaine dernière" }, vue, NOW)).conversationId;
      expect((await demander(A.ctx, { question: "et hier ?", conversationId: aide }, vue, NOW)).conversationId).toBe(
        aide,
      );
      expect((await listerConversations(A.ctx)).map((x) => x.id)).toEqual([aide]);
      expect((await lireConversation(A.ctx, aide, vue.view)).messages).toHaveLength(4);
      await expect(lireConversation(A.ctx, prive, vue.view)).rejects.toThrow(/introuvable/);
      await expect(demander(A.ctx, { question: "CA", conversationId: prive }, vue, NOW)).rejects.toThrow(/introuvable/);
      await expect(supprimerConversation(A.ctx, prive)).rejects.toThrow(/introuvable/);
      // La personne voit ce que l'assistance a demandé ; si elle continue la conversation, celle-ci devient privée.
      assistance.on = false;
      expect((await listerConversations(A.ctx)).map((x) => x.id)).toEqual(expect.arrayContaining([aide, prive]));
      await demander(A.ctx, { question: "CA du mois", conversationId: aide }, vue, NOW);
      assistance.on = true;
      expect(await listerConversations(A.ctx)).toEqual([]);
    } finally {
      assistance.on = false;
    }
  });

  it("copie de ses données : ses questions restent, les réponses suivent ses accès d'aujourd'hui (C13-155)", async () => {
    const membre = schema.memberships,
      societe = schema.organizations;
    const mien = and(eq(membre.userId, A.ctx.userId), eq(membre.organizationId, A.ctx.organizationId));
    await db.delete(schema.aiConversations).where(eq(schema.aiConversations.userId, A.ctx.userId));
    await db.update(societe).set({ modulePacks: TOUS }).where(eq(societe.id, A.ctx.organizationId));
    await demander(A.ctx, { question: "résultat de novembre" }, vue, NOW);
    await db.insert(schema.aiMessages).values({
      organizationId: A.ctx.organizationId,
      conversationId: (await listerConversations(A.ctx))[0]!.id,
      role: "assistant",
      content: "Ancien assistant : 4 321 €",
      createdAt: new Date("2030-01-01T00:00:00Z"),
    });
    const copie = async () =>
      (await exportMyAccount(A.ctx.userId, { ip: null })).rows
        .filter((r) => r[0] === "Conversation avec IA.LTAIR")
        .map((r) => r[2]!);
    const [question, reponse, ancienne] = await copie();
    expect(question).toBe("Vous : résultat de novembre");
    expect(reponse).toMatch(/^IA\.LTAIR : .*\d\s€/s);
    // Réponse sans ses droits enregistrés : l'écran ne la montre plus, la copie non plus.
    expect(ancienne).not.toContain("4 321");

    const [avant] = await db.select().from(membre).where(mien);
    const ferme = async () => {
      const lignes = await copie();
      expect(lignes[0]).toBe("Vous : résultat de novembre");
      expect(lignes.join()).not.toMatch(/\d\s€/);
    };
    try {
      // Droit perdu, puis société suspendue, puis accès retiré.
      await db.update(membre).set({ role: "staff" }).where(mien);
      await ferme();
      await db.update(membre).set({ role: avant!.role }).where(mien);
      const suspendre = (le: Date | null) =>
        db.update(societe).set({ suspendedAt: le }).where(eq(societe.id, A.ctx.organizationId));
      await suspendre(new Date());
      await ferme();
      await suspendre(null);
      expect((await copie())[1]).toBe(reponse);
      await db.delete(membre).where(mien);
      await ferme();
    } finally {
      await db.delete(membre).where(mien);
      await db.insert(membre).values(avant!);
      await db.update(societe).set({ suspendedAt: null }).where(eq(societe.id, A.ctx.organizationId));
    }
  });

  it("droit retiré depuis : l'ancienne réponse est masquée", async () => {
    const { conversationId } = await demander(A.ctx, { question: "résultat de novembre" }, vue, NOW);
    const apres = await lireConversation(seul(["sales.view"]), conversationId, vue.view);
    expect(apres.messages[1]!.reponse!.blocs[0]).toMatchObject({ sujet: "refus" });
    expect(JSON.stringify(apres.messages[1]!.reponse!.blocs)).not.toMatch(/\d €/);
  });

  it("droit complémentaire retiré depuis : motif d'absence et choses à faire masqués, le reste lisible (C13-092)", async () => {
    const droits: Permission[] = ["sales.view", "finance.view", "team.view", "team.sensitive"];
    const poser = async (question: string) => (await demander(seul(droits), { question }, vue, NOW)).conversationId;
    const absences = await poser("absences de novembre"),
      aFaire = await poser("que dois-je faire aujourd'hui ?");
    const lu = async (ctx: AccessContext, id: string) =>
      (await lireConversation(ctx, id, vue.view)).messages[1]!.reponse!.blocs.map((b) => b.sujet);
    expect(await lu(seul(droits), absences)).toEqual(["absences"]);
    expect(await lu(seul(droits), aFaire)).toContain("a_faire");
    // Le sujet reste permis (« team.view »), pas le motif : donnée de santé.
    expect(await lu(seul(["sales.view", "finance.view", "team.view"]), absences)).toEqual(["refus"]);
    expect(await lu(seul(["sales.view"]), aFaire)).not.toContain("a_faire");
    expect(await lu({ ...seul(droits), establishmentIds: [bistrot] }, aFaire)).not.toContain("a_faire");
    // Un droit gagné ne masque rien.
    expect(await lu(seul([...droits, "purchases.view"]), absences)).toEqual(["absences"]);
    // Réponse enregistrée avant cette règle : masquée par prudence, sauf pour qui a tous les droits.
    await db.execute(
      sql`UPDATE ai_messages SET tools = (SELECT jsonb_agg(x) FROM jsonb_array_elements(tools) x WHERE x->>'name' <> 'droits') WHERE conversation_id = ${absences} AND role = 'assistant'`,
    );
    expect(await lu(seul(droits), absences)).toEqual(["refus"]);
    expect(await lu(A.ctx, absences)).toEqual(["absences"]);
  });

  it("effacer supprime les messages ; le journal garde le geste, pas la question", async () => {
    const { conversationId } = await demander(A.ctx, { question: "CA secret d'hier" }, vue, NOW);
    await supprimerConversation(A.ctx, conversationId);
    expect(
      await db.select().from(schema.aiMessages).where(eq(schema.aiMessages.conversationId, conversationId)),
    ).toEqual([]);
    const [trace] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, conversationId));
    expect(trace).toBeDefined();
    expect(JSON.stringify(trace)).not.toContain("secret");
  });

  it("questions vides, trop longues ou trop nombreuses refusées", async () => {
    await expect(demander(B.ctx, { question: "  " }, vue)).rejects.toThrow(/Écrivez/);
    await expect(demander(B.ctx, { question: "a".repeat(501) }, vue)).rejects.toThrow(/trop longue/);
    for (let i = 0; i < PAR_MINUTE; i++) await demander(B.ctx, { question: "bonjour" }, vue);
    await expect(demander(B.ctx, { question: "bonjour" }, vue)).rejects.toThrow(/attendez une minute/);
  });

  it("un an sans question : effacé la nuit, pas avant", async () => {
    const mine = () => listerConversations(A.ctx, 100).then((x) => x.length);
    const n = await mine();
    expect(n).toBeGreaterThan(0);
    await db.update(schema.aiConversations).set({ updatedAt: new Date("2025-12-24T00:00:00Z") });
    await runRetention(new Date("2026-12-23T03:00:00Z"));
    expect(await mine()).toBe(n);
    await runRetention(new Date("2026-12-25T03:00:00Z"));
    expect(await mine()).toBe(0);
  });
});

describe("lecture de la question", () => {
  const sites = [
    { id: "1", name: "Le Bistrot Rouge" },
    { id: "2", name: "Comptoir Vert" },
  ];
  it("établissement : nom entier ou mot qui n'appartient qu'à lui", () => {
    expect(trouverSite("ca du bistrot rouge hier", sites).id).toBe("1");
    expect(trouverSite("ca du comptoir vert", sites).id).toBe("2");
    expect(trouverSite("ca d hier", sites).id).toBeNull();
    // « Le comptoir gagne combien », « combien vend le bistrot » : une adresse gagne ou vend (C15-240).
    expect(trouverSite("le comptoir gagne combien par mois", sites).id).toBe("2");
    expect(trouverSite("combien vend le bistrot par semaine", sites).id).toBe("1");
    expect(trouverSite("ca de tous les etablissements", sites).tous).toBe(true);
  });
  it("comparaison séparée de la question", () => {
    expect(separerComparaison("ca de novembre par rapport a octobre")).toEqual({
      principal: "ca de novembre",
      contre: "octobre",
    });
    expect(separerComparaison("ca de novembre").contre).toBeNull();
  });
  it("chaque sujet a un droit cohérent avec sa page", () => {
    for (const i of INTENTIONS)
      expect(i.droits.length > 0 || ["a_faire", "capacites", "politesse"].includes(i.id as IntentionId), i.id).toBe(
        true,
      );
  });
});
