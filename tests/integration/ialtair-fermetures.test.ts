/** IA.LTAIR : fermeture chiffrée, jours fériés, période à battre, couverts d'un service, deux adresses. Attendus posés à la main. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import type { Contexte } from "@/lib/ialtair/reponse";
import { addDaysIso } from "@/lib/reports/period";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { saveServicePeriod } from "@/lib/services/finance/sales-settings";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Jeudi 24 décembre 2026, midi à Paris.
const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
const adresses: string[] = [];
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
/** Les réponses d'une conversation, question par question. */
const suite = async (qs: string[], ctx = A.ctx) => {
  let avant: Contexte | null = null;
  const out = [];
  for (const q of qs) {
    const r = await repondre(ctx, q, vue, avant, NOW);
    avant = r.contexte;
    out.push(r.blocs.map((b) => ({ ...b, texte: plat(b.texte), points: (b.points ?? []).map(plat) })));
  }
  return out;
};
const un = async (q: string, ctx = A.ctx) => (await suite([q], ctx))[0]![0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fermetures");
  B = await makeTenant("Voisin");
  const o = A.ctx.organizationId;
  const companyId = (await createCompany(A.ctx, { legalName: "Fermetures SAS" })).id;
  // Chaque jour, depuis le 1er janvier 2025 : le café fait 100 €, la brasserie 300 € (200 € à midi, 100 € le soir).
  const jours: string[] = [];
  for (let j = "2025-01-01"; j <= "2026-12-23"; j = addDaysIso(j, 1)) jours.push(j);
  for (const [name, ventes] of [
    ["Café Martin", [["12:30:00", 100, 10]]],
    [
      "Brasserie Martin",
      [
        ["12:30:00", 200, 20],
        ["20:15:00", 100, 5],
      ],
    ],
  ] as const) {
    const establishmentId = (await createEstablishment(A.ctx, { companyId, name })).id;
    adresses.push(establishmentId);
    const [batch] = await db
      .insert(schema.salesImportBatches)
      .values({
        organizationId: o,
        establishmentId,
        source: "csv",
        fileName: "caisse.csv",
        fileSha256: name,
        rowCount: 1,
        totalHt: "0",
        totalTtc: "0",
        periodFrom: jours[0]!,
        periodTo: jours.at(-1)!,
        status: "completed",
        importedBy: A.ctx.userId,
      })
      .returning({ id: schema.salesImportBatches.id });
    const lignes = jours.flatMap((jour) =>
      ventes.map(([soldTime, ht, covers], i) => {
        // Noël 2025 : cinq fois plus au café. Le 1er mai 2026 : fermé partout. Décembre 2025 : 50 € de plus au café.
        const montant =
          name === "Café Martin" ? (jour === "2025-12-25" ? 500 : jour.startsWith("2025-12") ? 150 : ht) : ht;
        return {
          organizationId: o,
          establishmentId,
          batchId: batch!.id,
          businessDate: jour,
          ticketRef: `F${jour}-${i}`,
          formatVersion: 2,
          soldTime,
          product: "Plat du jour",
          category: "Cuisine",
          quantity: "1",
          amountHt: `${montant}.00`,
          vatRate: "0.1000",
          vatAmount: "0.00",
          amountTtc: `${montant}.00`,
          covers,
          rowHash: `${name}-${jour}-${i}`,
        };
      }),
    );
    const ouverts = lignes.filter((l) => l.businessDate !== "2026-05-01");
    for (let i = 0; i < ouverts.length; i += 500)
      await db.insert(schema.salesEntries).values(ouverts.slice(i, i + 500));
  }
}, 120_000);
afterAll(async () => {
  await pool.end();
});

describe("Une fermeture", () => {
  it("compte une semaine d'après la moyenne du mois", async () => {
    const b = await un("Combien je perds si je ferme une semaine en août ?");
    expect(b.titre).toBe("Si vous fermez");
    // 400 € par jour sur les deux adresses.
    expect(b.texte).toContain("Environ 2 800,00 € HT de ventes en moins pour 7 jours");
    expect(b.texte).toContain("Je ne connais pas assez vos achats");
    expect(b.certitude).toBe("partielle");
  });
  it("compare un jour férié à venir au même férié, un an avant", async () => {
    const b = await un("Si je ferme demain, je perds combien ?");
    // Noël 2025 : 500 € au café, 300 € à la brasserie. Le jeudi d'avant ou le vendredi 26 diraient 450 €.
    expect(b.texte).toContain("D'après les ventes du 25/12/2025 : environ 800,00 € HT");
    expect(b.points.join(" ")).toContain("Noël un an avant");
  });
  it("lit « j'ai intérêt à fermer » et la durée écrite en jours", async () => {
    expect((await un("Est-ce que j'ai intérêt à fermer du 1er au 15 août ?")).texte).toContain("6 000,00 € HT");
    expect((await un("on ferme trois jours en août, je perds combien")).texte).toContain("1 200,00 € HT");
  });
  it("demande les jours quand ils manquent, et ne chiffre rien sans ventes", async () => {
    expect((await un("et si je ferme")).texte).toContain("Quels jours voulez-vous fermer");
    const voisin = await un("Si je ferme une semaine en août", B.ctx);
    expect(voisin.texte).not.toMatch(/\d+,\d\d €/);
  });
  it("garde le jour type pour « fermer le lundi »", async () => {
    expect((await un("Si je ferme le lundi")).sujet).toBe("ventes_detail");
  });
});

describe("Les jours fériés", () => {
  it("les classe et compte ceux sans vente à part", async () => {
    const b = await un("Quel jour férié marche le mieux ?");
    expect(b.texte).toContain("Le plus fort : Noël, le jeudi 25/12/2025, 800,00 € HT");
    expect(b.tableau!.lignes.some((l) => l[0] === "Fête du Travail")).toBe(false);
    expect((b.aSavoir ?? []).join(" ")).toContain("1 jour férié sans vente");
  });
  it("donne toujours la date du prochain", async () => {
    expect((await un("C'est quand le prochain jour férié ?")).points[0]).toContain("25/12/2026 : Noël");
  });
});

describe("Une période à battre", () => {
  it("compare ce mois-ci au même mois, un an avant", async () => {
    const b = await un("Combien il me manque ce mois-ci pour battre l'an dernier ?");
    // Décembre 2025 : 31 × 450 + 350 = 14 300 € ; déjà faits : 23 × 400 = 9 200 €.
    expect(b.texte).toContain("Il manque 5 100,00 € HT");
    expect(b.texte).toContain("9 200,00 € HT déjà faits");
    expect(b.points[0]).toContain("14 300,00 €");
  });
  it("prend le mois nommé", async () => {
    // Novembre 2026 : 30 × 400 = 12 000 €.
    expect((await un("Est-ce que je vais dépasser novembre ?")).texte).toContain("Il manque 2 800,00 € HT");
  });
  it("lit « mieux que l'an dernier depuis janvier » sur toute l'année", async () => {
    expect((await un("Je fais mieux que l'an dernier depuis janvier ?")).portee).toContain(
      "1er janvier au 23 décembre",
    );
  });
});

describe("La conversation", () => {
  it("compare hier au même jour de la semaine dernière, et non à la semaine entière", async () => {
    const [, b] = await suite(["CA d'hier", "et par rapport à la semaine dernière ?"]);
    expect(b![0]!.texte).toContain("mercredi 16/12/2026");
    expect(b![0]!.texte).toContain("stable");
  });
  it("dit pourquoi un service ne se compte pas sans ses horaires", async () => {
    const b = await un("combien de couverts hier soir");
    expect(b.texte).toContain("vos services ont leurs horaires");
    const regler = async (e: string) => {
      await saveServicePeriod(A.ctx, e, { name: "Midi", start: "11:00", end: "16:00" });
      await saveServicePeriod(A.ctx, e, { name: "Soir", start: "18:00", end: "23:30" });
    };
    // La brasserie seule est réglée : les 10 couverts du café ne sont ni perdus, ni rangés au hasard.
    await regler(adresses[1]!);
    const moitie = (await un("combien de couverts hier soir")).texte;
    expect(moitie).toContain("Au moins 5 couverts le soir");
    expect(moitie).toContain("10 autres couverts de la caisse n'ont ni service ni heure");
    await regler(adresses[0]!);
  });
  it("donne les couverts du soir, puis du midi et d'un autre jour", async () => {
    const [soir, midi, avant] = await suite(["combien de couverts hier soir", "et le midi ?", "et avant-hier ?"]);
    expect(soir![0]!.texte).toContain("5 couverts le soir");
    expect(midi![0]!.texte).toContain("30 couverts le midi");
    expect(avant![0]!.titre).toBe("Couverts le midi");
    expect(avant![0]!.portee).toContain("22 décembre");
  });
  it("ne confond pas les couverts à venir ni les personnes au travail", async () => {
    expect((await un("combien de couverts demain soir")).sujet).toBe("reservations");
    expect((await un("combien de personnes travaillent samedi midi")).sujet).toBe("equipe_jour");
  });
  it("revient aux deux adresses pour « lequel gagne le plus ? »", async () => {
    // Un loyer ce jour-là : 40 € au café, 50 € à la brasserie.
    for (const [i, amountHt] of ["40", "50"].entries())
      await createExpense(A.ctx, {
        establishmentId: adresses[i]!,
        category: "rent",
        label: "Loyer fictif",
        periodStart: "2026-12-23",
        periodEnd: "2026-12-23",
        amountHt,
        vatRate: "20",
        dataStatus: "real_unvalidated",
      });
    const r = await suite(["combien la brasserie a fait hier", "et le café ?", "lequel gagne le plus d'argent ?"]);
    expect(r[1]![0]!.texte).toContain("100,00 € HT");
    // La période seule est reprise, et non les mots de la première question.
    const c = await suite(["ticket moyen de la brasserie en novembre", "laquelle vend le plus ?"]);
    expect(c[1]![0]!.texte).toContain(
      "Brasserie Martin vend le plus : 9 000,00 € HT, soit 75 % du total, contre 3 000,00 € HT",
    );
    expect(r[2]!.map((b) => [b.titre, b.portee, b.texte])).toEqual([
      ["Résultat estimé", "mercredi 23 décembre 2026 · Brasserie Martin", expect.stringContaining("250,00 €")],
      ["Résultat estimé", "mercredi 23 décembre 2026 · Café Martin", expect.stringContaining("60,00 €")],
    ]);
  });
  it("ne choisit rien quand il n'y a rien à départager", async () => {
    expect((await un("lequel est le plus rentable ?")).titre).toBe("De quoi parlez-vous ?");
  });
});

describe("Une adresse ou un produit", () => {
  it.each([
    ["Le café est-il rentable ?", "resultat", "Café Martin"],
    ["Qui travaille au café demain ?", "equipe_jour", "Café Martin"],
    ["Résultat du café en novembre", "resultat", "Café Martin"],
    ["Combien de couverts au café hier midi", "couverts", "Café Martin"],
  ])("%s", async (q, sujet, nom) => {
    const b = await un(q);
    expect(b.sujet).toBe(sujet);
    expect(b.portee).toContain(nom);
  });
  it("laisse le produit quand la question parle de ventes ou de prix", async () => {
    expect((await un("ventes de café")).titre).toBe("Ventes : café");
    expect((await un("prix du café")).sujet).toBe("prix_produit");
  });
  it.each([
    ["Quel restaurant a les meilleurs avis ?", "avis"],
    ["Quel restaurant a le plus de retards ?", "retards"],
    ["Quel restaurant a le plus gros stock ?", "stock"],
  ])("%s : pas le CA à la place", async (q, sujet) => {
    expect((await un(q)).sujet).toBe(sujet);
  });
});

describe("Une adresse écartée, une part, un jour de la semaine", () => {
  it.each([
    ["CA de novembre sans le café", "Brasserie Martin", "9 000,00 € HT"],
    ["CA de novembre sans la brasserie", "Café Martin", "3 000,00 € HT"],
    ["CA du café en novembre", "Café Martin", "3 000,00 € HT"],
    ["Couverts hors café hier", "Brasserie Martin", "25 couverts"],
  ])("%s", async (q, nom, montant) => {
    const b = await un(q);
    expect(b.portee).toContain(nom);
    expect(b.texte).toContain(montant);
  });
  it("n'inverse pas « sans la brasserie » sur la masse salariale", async () => {
    const b = await un("Masse salariale sans la brasserie");
    expect(b.portee).toContain("Café Martin");
    expect(b.portee).not.toContain("Brasserie");
  });
  it("garde la boisson pour « ventes de café »", async () => {
    expect((await un("ventes de café hier")).portee).toContain("tous les établissements");
  });
  it.each([
    "Part de la brasserie dans le CA de novembre",
    "Le café représente combien du chiffre en novembre",
    "Quel pourcentage du CA fait la brasserie en novembre",
  ])("%s", async (q) => {
    expect((await un(q)).texte).toContain("Brasserie Martin vend le plus : 9 000,00 € HT, soit 75 % du total");
  });
  it.each(["CA des lundis de novembre", "CA du lundi en novembre", "ventes des lundis de novembre"])(
    "%s : cinq lundis, et non le mois entier",
    async (q) => {
      expect((await un(q)).texte).toContain(
        "400,00 € HT en moyenne le lundi, sur 5 jours de vente. En tout : 2 000,00 €",
      );
    },
  );
  it("prend le lundi de la semaine dite", async () => {
    expect((await un("CA du lundi de la semaine dernière")).portee).toContain("14 décembre 2026");
    expect((await un("CA du lundi de cette semaine")).portee).toContain("21 décembre 2026");
    expect((await un("CA du lundi")).portee).toContain("21 décembre 2026");
  });
});

describe("Ce qui n'est pas répondu est dit", () => {
  it.each([
    ["Qui a le plus gros salaire ?", "Qui coûte le plus"],
    ["Qui a validé la dernière commande ?", "Qui a passé la commande"],
    ["Traçabilité du saumon", "Traçabilité d'un produit"],
    ["Quel post a le mieux marché ?", "Réseaux sociaux"],
    ["Quel jour est prélevé le loyer ?", "Date d'un prélèvement"],
    ["Comment exporter mes ventes ?", "Exporter des données"],
  ])("%s", async (q, titre) => {
    expect((await un(q)).titre).toBe(titre);
  });
  it.each(["achats metro nov", "factures metro", "achats grossibel en novembre"])(
    "%s : le fournisseur inconnu est dit, sans le total à la place",
    async (q) => {
      expect((await un(q)).texte).toContain("Je ne trouve pas de fournisseur");
    },
  );
  it("garde le rayon demandé et les dépenses par fournisseur", async () => {
    expect((await un("achats boisson nov")).titre).toBe("Achats « boisson »");
    expect((await un("combien je dépense par fournisseur")).sujet).toBe("achats");
  });
  it("ne passe aucun appel", async () => {
    expect((await un("Appelle le fournisseur")).sujet).toBe("action");
  });
});
