/** IA.LTAIR : questions neuves des tours 113 et 114 (C15-1642 à C15-1683). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { addDaysIso } from "@/lib/reports/period";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
type Locataire = Awaited<ReturnType<typeof makeTenant>>;
let T: Locataire;
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};
const dire = async (...questions: string[]) => (await poser(...questions))[0]!;

/** Une adresse, avec le CA hors taxe de chaque date. */
async function adresse(
  t: Awaited<ReturnType<typeof makeTenant>>,
  nom: string,
  jours: readonly (readonly [string, string, string | null, number | null, string])[],
) {
  const companyId = (await createCompany(t.ctx, { legalName: `${nom} SAS` })).id;
  const establishmentId = (await createEstablishment(t.ctx, { companyId, name: nom })).id;
  const [lot] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: t.org.id,
      establishmentId,
      source: "csv_altair_v2",
      fileName: "ventes.csv",
      fileSha256: "0".repeat(64),
      rowCount: jours.length,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: jours[0]![0],
      periodTo: jours.at(-1)![0],
      status: "completed",
      importedBy: t.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    jours.map(([businessDate, ht, service, covers, product], n) => ({
      organizationId: t.org.id,
      establishmentId,
      batchId: lot!.id,
      businessDate,
      ticketRef: `${nom}-${n}`,
      category: "Plats",
      product,
      covers,
      quantity: "1",
      amountHt: ht,
      vatRate: "0",
      vatAmount: "0",
      amountTtc: ht,
      service,
      formatVersion: 2,
      rowHash: `tour113-${nom}-${n}`,
    })),
  );
  return establishmentId;
}

/** Un midi et un soir chaque jour depuis janvier 2025 ; le samedi est plus fort, février plus faible, juin plus fort. */
const ventes = Array.from({ length: 722 }, (_, n) => addDaysIso("2025-01-01", n))
  .filter((d) => d !== "2026-11-09")
  .flatMap((d) => {
    const samedi = new Date(`${d}T12:00:00Z`).getUTCDay() === 6;
    const mois = d.slice(5, 7);
    const midi = d === "2026-12-12" ? "900.00" : mois === "02" ? "50.00" : mois === "06" ? "150.00" : "100.00";
    return [
      [d, midi, "Midi", 4, "Formule midi"] as const,
      [d, samedi ? "300.00" : "200.00", "Soir", 5, "Plat du soir"] as const,
      [d, "20.00", "Midi", null, "Café"] as const,
    ];
  });

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("tour113");
  const establishmentId = await adresse(T, "Bistrot Essai", ventes);
  const personne = async (firstName: string, jours: readonly string[], timeMeasure?: "jours") => {
    const { id } = await createEmployee(T.ctx, {
      establishmentId,
      team: "Salle",
      firstName,
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
        ...(timeMeasure ? { timeMeasure } : {}),
      },
    });
    for (const date of jours)
      await createShift(T.ctx, { establishmentId, employeeId: id, date, startTime: "10:00", endTime: "18:00" });
  };
  await personne("Nadia", ["2026-12-21", "2026-12-22"]);
  await personne("Oscar", ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-26"]);
});
afterAll(async () => {
  await pool.end();
});

describe("la bonne réponse, avec son chiffre", () => {
  it("compare le midi au midi de la semaine d'avant, et non à toute la journée", async () => {
    const b = await dire("Combien j'ai fait hier midi ?", "c'est mieux que la semaine dernière ?");
    expect(b.titre).toBe("Ventes : le midi");
    expect(b.texte).toContain("mercredi 16 décembre 2026");
  });
  it("met une hausse de salaire sur l'année", async () =>
    expect((await dire("Je voudrais augmenter Nadia de 100 euros", "ça me coûte combien par an ?")).texte).toMatch(
      /1\s200,00\s€ brut/,
    ));
  it("cherche le meilleur jour dans la semaine dont on parle", async () => {
    const b = await dire("Est-ce que la semaine a été bonne ?", "quel jour surtout ?");
    expect(b.portee).toContain("du 21 au 23 décembre 2026");
  });
  it("lit 10 % de clients en plus comme 10 % de ventes en plus", async () => {
    const b = await dire("Si je baisse mes prix de 10 % je perds combien ?", "et si j'ai 10 % de clients en plus ?");
    expect(b.titre).toBe("Simulation");
    expect(b.texte).toMatch(/^Avec 10 % de ventes en plus/);
  });
  it("donne les jours fériés à venir d'un mois", async () => {
    const b = await dire("On ferme quel jour férié en janvier ?");
    expect(b.titre).toBe("Jours fériés");
    expect(b.points!.join()).toContain("01/01/2027");
  });
});

describe("le bon sujet", () => {
  it.each([
    [["Combien d'heures j'ai fait faire en trop ?"], "Heures supplémentaires"],
    [["Combien me coûte le gaspillage ?", "comment faire moins ?"], "Réduire le gaspillage"],
    [["Le contrôleur est là", "il veut voir quoi ?"], "Un contrôle d'hygiène peut arriver sans prévenir"],
    [["Je pars en vacances deux semaines, qui gère ?"], "Préparer votre absence"],
    [["J'ai un groupe de 40 personnes samedi", "et en cuisine ?"], "L'équipe pour un groupe"],
    [["Quelle heure est la plus calme ?", "je pourrais fermer à ce moment ?"], "Fermer aux heures calmes"],
    [["Combien gagne mon chef par mois ?", "et de l'heure ?"], "Salaire d'une personne"],
    [["Le chef et le second ne se parlent plus"], "Un conflit dans l'équipe"],
    [["Deux serveurs se disputent"], "Un conflit dans l'équipe"],
    [["J'ai oublié de déclarer un salarié"], "Un salarié sans contrat ou non déclaré"],
    [["J'ai oublié de déclarer un salarié", "je risque quoi ?"], "Les peines pour travail dissimulé"],
    [["C'est quoi le SMIC horaire ?", "et avec les charges ?"], "Coût d'une embauche"],
    [["Est-ce que mes salariés sont tous déclarés ?"], "DPAE"],
    [["Combien de tickets hier ?", "et en moyenne ?"], "Tickets de caisse"],
    [["Un client veut être remboursé", "je suis obligé ?"], "Rembourser un client"],
    [["C'est quoi un bon coût matière ?", "comment j'y arrive ?"], "Faire baisser le coût des marchandises"],
    [["Le banquier demande mes chiffres"], "Le dossier pour un prêt"],
    [["Le banquier demande mes chiffres", "lesquels exactement ?"], "Le dossier pour un prêt"],
    [["Est-ce que la viande est encore bonne ?"], "Savoir si un produit est encore bon"],
    [["Je n'ai plus de monnaie"], "Plus de monnaie pour rendre"],
    [["Un salarié refuse de signer son planning"], "Un planning non signé"],
    [["Le serveur a renversé du vin sur un client", "je paie le pressing ?"], "Un client taché pendant le service"],
    [["Il fait chaud en cuisine"], "Chaleur en cuisine"],
    [["Il fait chaud en cuisine", "à partir de combien je dois arrêter ?"], "Chaleur en cuisine"],
    [
      ["Combien d'heures travaille Nadia cette semaine ?", "il a le droit d'en faire plus ?"],
      "Durée maximale par semaine",
    ],
    [["Quelle est la date de mon prochain contrôle ?"], "Contrôle officiel"],
    [["Mon comptable me réclame les factures"], "Les factures pour le comptable"],
    [["Quel mois je devrais fermer pour les vacances ?"], "Ventes par mois"],
    [["Combien coûte un arrêt maladie ?", "qui paie ?"], "Qui paie pendant un arrêt maladie"],
    [["J'ai trop de personnel ce soir", "je peux en renvoyer un ?"], "Laisser partir quelqu'un un soir calme"],
    [["Je veux connaître mon bénéfice d'hier", "pourquoi c'est pas sûr ?"], "Résultat estimé"],
    [["Je veux faire une soirée à thème"], "Organiser une soirée spéciale"],
    [["Mon chef demande une prime", "combien je peux lui donner ?"], "Une prime demandée"],
    [["Si ma fréquentation augmente de 10 %"], "Simulation"],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toBe(titre));

  it("ne prend pas une question sur les ventes pour un conseil", async () => {
    expect((await dire("Combien j'ai vendu ce soir-là, hier ?")).sujet).toBe("ca");
    expect((await dire("Qui a signé son planning ?")).titre).toBe("Plannings signés");
  });
});
