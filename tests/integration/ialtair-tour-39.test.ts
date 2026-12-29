/** IA.LTAIR : 270 questions posées à neuf (audit 360°, tour 39, C15-332 à 345). Attendus posés à la main. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Bloc, Reponse } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const view = viewOf({ modulePacks: PACKS.map((p) => p.code) });
const vue: Vue = { view, isDemo: false, guides: async () => HELP_GUIDES };
let A: Awaited<ReturnType<typeof makeTenant>>;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const direAvec = async (v: Vue, ...questions: string[]): Promise<Bloc> => {
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(A.ctx, q, v, r?.contexte ?? null, NOW);
  const b = r!.blocs[0]!;
  return { ...b, texte: plat(b.texte), points: (b.points ?? []).map(plat) };
};
const dire = (...questions: string[]) => direAvec(vue, ...questions);
const guide = (slug: string) => HELP_GUIDES.find((g) => g.slug === slug)!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour39");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour39 SAS" })).id;
  const establishmentId = (await createEstablishment(A.ctx, { companyId, name: "Café Test" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Brasserie Test" });
  for (const firstName of ["Lou", "Alex"])
    await createEmployee(A.ctx, {
      establishmentId,
      team: "Cuisine",
      firstName,
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-03-02", position: "Commis", weeklyHours: "35", hourlyRateGross: "13" },
    });
}, 60_000);
afterAll(() => pool.end());

describe("IA.LTAIR, tour 39 : les gestes et les événements", () => {
  it.each([
    ["Comment j'ajoute un fournisseur ?", "ajouter-un-fournisseur"],
    ["Je veux donner une prime de Noël", "saisir-une-prime"],
    ["J'ai reçu moins que ce que j'ai commandé", "recevoir-une-livraison"],
    ["Où sont passées mes factures de novembre ?", "retrouver-une-facture"],
    ["J'ai trop de stock", "reperer-le-stock-qui-dort"],
    ["Que répondre à un avis négatif ?", "repondre-a-un-avis"],
    ["Comment signaler une panne ?", "signaler-une-panne"],
    ["Un salarié veut un acompte", "traiter-un-acompte"],
    ["Pourquoi mon stock est faux ?", "comprendre-un-stock-qui-ne-bouge-pas"],
    ["Comment imprimer le planning ?", "imprimer-le-planning"],
    ["J'ai besoin d'un plombier", "trouver-un-numero-utile"],
    // Un prénom de l'équipe n'est pas un mot inconnu.
    ["Je veux augmenter Lou", "faire-un-avenant"],
  ])("les étapes du guide de l'Aide, telles qu'elles sont écrites : %s", async (q, slug) => {
    const b = await dire(q);
    const g = guide(slug);
    expect(b.titre).toBe(g.title);
    expect(b.points).toEqual(g.steps.map((s, i) => plat(`${i + 1}. ${s}`)));
    expect(b.liens?.map((l) => l.href)).toEqual(expect.arrayContaining([g.href, `/aide/${slug}`]));
  });

  it("un guide que le compte ne peut pas suivre n'est jamais montré", async () => {
    const b = await direAvec({ view, isDemo: false, guides: async () => [] }, "Je veux donner une prime de Noël");
    expect(b.points).toEqual([]);
  });

  it("un chiffre demandé reste un chiffre, un mot inconnu de l'Aide reste incompris", async () => {
    for (const q of ["Comment baisser ma masse salariale ?", "Comment gagner plus ?"])
      expect((await dire(q)).sujet).toBe("rentabilite");
    expect((await dire("Comment s'est passée la journée d'hier ?")).sujet).toBe("compte_rendu");
    expect((await dire("Combien de factures en retard ?")).sujet).toBe("a_payer");
    expect((await dire("Comment faire une béchamel ?")).sujet).toBe("incompris");
  });

  it("une question mal comprise donne un guide sans le dire sûr", async () => {
    // « Le contrôleur est là » reçoit la bonne consigne depuis le tour 145 HACCP : une autre question mal comprise.
    const b = await dire("Le piège est plein");
    expect(b.certitude).toBe("partielle");
    expect(b.texte).toMatch(/^Je ne suis pas certain/);
  });

  it.each([
    ["Un salarié s'est coupé en cuisine", "Accident au travail", /48 heures/],
    ["un salarié a eu un accident au travail", "Accident au travail", /48 heures/],
    ["comment finir une période d'essai", "Arrêter une période d'essai", /2 semaines après un mois/],
    ["Une serveuse est enceinte, qu'est-ce que je fais ?", "Une salariée enceinte", /sans perte de salaire/],
    ["Le plongeur est absent depuis 3 jours sans nouvelle", "Un salarié absent sans nouvelles", /au moins 15 jours/],
    ["Combien de jours de préavis en période d'essai ?", "Arrêter une période d'essai", /2 semaines après un mois/],
    ["C'est quoi une rupture conventionnelle ?", "Rupture conventionnelle", /15 jours pour changer d'avis/],
    ["Quelqu'un part à la retraite, que faire ?", "Un départ à la retraite", /Terminer le contrat/],
    ["Je peux payer un extra en liquide ?", "Payer un salaire en espèces", /1 500 €/],
    ["C'est quoi la différence entre marge et bénéfice ?", "Marge et bénéfice", /aucun bénéfice/],
    ["Quels papiers demander à un nouveau ?", "Papiers d'un nouveau salarié", /DPAE/],
    ["Quel est le délai pour payer un fournisseur ?", "Délai pour payer un fournisseur", /20 jours/],
    ["Un client a trouvé un cheveu dans son plat", "Un client a trouvé quelque chose dans son plat", /coiffe/],
    ["On m'a volé la caisse", "Un vol au restaurant", /assurance/],
    ["Mon associé peut voir mes chiffres ?", "Qui voit vos chiffres", /rôle/],
    ["Mes données sont sauvegardées ?", "Sauvegarde de vos données", /chaque nuit/],
    ["Un client veut être remboursé", "Rembourser un client", /caisse/],
    ["Qui a eu un accident du travail cette année ?", "Accidents du travail notés", /Aucun accident/],
    ["qui a eu un accident au travail cette année", "Accidents du travail notés", /Aucun accident/],
    ["Je peux augmenter tout le monde de 100 euros ?", "Augmenter toute l'équipe", /cotisations/],
    ["Quel est mon taux d'endettement ?", "Endettement", /emprunts/],
    ["Combien de followers j'ai ?", "Réseaux sociaux", /./],
  ] as const)("une règle, et non un chiffre sans rapport : %s", async (q, titre, texte) => {
    const b = await dire(q);
    expect(b.titre).toBe(titre);
    expect(b.texte).toMatch(texte);
  });
});

describe("IA.LTAIR, tour 39 : les chiffres et le froid", () => {
  it.each([
    ["J'ai 15 % de réduction sur 480 €, ça fait combien ?", /^408,00 € à payer, soit 72,00 €/],
    ["Combien de kilos de viande pour 80 personnes à 180 g ?", /^14,4 kg/],
  ])("calcul : %s", async (q, texte) => {
    const b = await dire(q);
    expect(b.sujet).toBe("calcul");
    expect(b.texte).toMatch(texte);
  });

  it.each([
    ["Le frigo du bar est à 9 degrés", /Réfrigérateur.*hors limite/],
    ["Le congélateur est à -12", /−12 °C, c'est hors limite/],
    ["La chambre froide affiche 7", /hors limite/],
    ["Le frigo est à 3", /dans la limite/],
    ["À quelle température servir la soupe ?", /63 °C/],
    ["Combien de temps on peut laisser un plat dehors ?", /pas une durée/],
  ])("froid : %s", async (q, texte) => expect((await dire(q)).texte).toMatch(texte));

  it("« et à Alex ? » garde le compteur, « dont en retard ? » garde les factures", async () => {
    expect((await dire("Combien de jours de vacances il reste à Lou ?", "et à Alex ?")).titre).toBe(
      "Congés payés restants",
    );
    expect((await dire("Combien je dois à mes fournisseurs ?", "dont en retard ?")).sujet).toBe("a_payer");
  });

  it.each([
    ["Qui a oublié de badger en sortant ?", "retards"],
    ["Combien d'heures sont prévues la semaine prochaine ?", "absences"],
    ["Combien d'électricité par mois ?", "charges"],
    ["Combien m'a coûté l'équipe dimanche ?", "personnel"],
    ["Quand passe le technicien pour la hotte ?", "documents"],
    ["Quand est-ce que je paye la TVA ?", "echeances"],
    ["Montre-moi les ventes par heure samedi", "ventes_detail"],
    ["Qui est le moins cher pour les tomates ?", "prix_produit"],
    ["Je voudrais savoir si décembre est meilleur que novembre", "ca"],
    ["Qui est arrivé ce mois-ci ?", "equipe_jour"],
    ["Le ménage de ce matin est fait ?", "haccp"],
  ])("le bon sujet : %s", async (q, sujet) => expect((await dire(q)).sujet).toBe(sujet));

  it("« Le café test fait mieux que la brasserie » compare les deux adresses", async () =>
    expect((await dire("Le café test fait mieux que la brasserie ?")).portee ?? "").not.toMatch(/Café Test$/));

  it("« plus de vin que de bière » lit les deux produits", async () => {
    const r = await repondre(A.ctx, "Je vends plus de vin que de bière ?", vue, null, NOW);
    expect(r.blocs.map((b) => b.titre)).toEqual(["Ventes : vin", "Ventes : bière"]);
  });
});
