/** Dernière étape d'IA.LTAIR : les questions proposées et ce que la conversation retient. */

import { direPaiement, signalerOublis } from "@/lib/ialtair/mots-oublies";
import { direAncienPrevu } from "@/lib/ialtair/avenir";
import { direPremiers, direRang } from "@/lib/ialtair/rang";
import { direTendance } from "@/lib/ialtair/tendance";
import { lireQuestion } from "@/lib/ialtair/intentions";
import { lirePeriode } from "@/lib/ialtair/periode";
import { demandeTicketParJour, demandeHeuresSup, paiementDemande, paiementsMoisParMois } from "@/lib/ialtair/precision";
import { type Bloc, type Reponse } from "@/lib/ialtair/reponse";
import { phraseDuCalcul } from "@/lib/ialtair/calculs";
import { SUR_UNE_PERSONNE, precise, SANS_SUITE } from "@/lib/services/steering/ialtair-sujets";
import { periodeEcrite, uniquesTexte, sansRedite } from "@/lib/services/steering/ialtair-periodes";
import { sujetPermis } from "@/lib/services/steering/ialtair-exemples";
import { SUITES } from "@/lib/services/steering/ialtair-reponseurs";
import { type Echange, type Cloture } from "@/lib/services/steering/ialtair-echange";
import { type Portee } from "@/lib/services/steering/ialtair-portee";
import { MOUVEMENTS } from "@/lib/services/steering/ialtair-tresorerie";
import { lecteurDePeriode } from "@/lib/services/steering/ialtair-reponse";

/** « Résume-moi la semaine en 3 lignes » : le compte rendu seul, sans les cinq autres sujets. */
const enBref = (question: string, blocs: Bloc[]): Bloc[] =>
  blocs[0]?.sujet === "compte_rendu" &&
  /(?<= |^)(?:en (?:\d|une|deux|trois|quatre|cinq|quelques) (?:lignes?|phrases?|mots)|en bref|en resume|plus court|trop long|raccourcis|vite fait|rapidement)(?= |$)/.test(
    question,
  )
    ? blocs.slice(0, 1)
    : blocs;

/** Deux sujets lus dans la même question peuvent mener à la même réponse : elle ne se dit qu'une fois. */
const sansDoublon = (blocs: Bloc[]): Bloc[] =>
  blocs.filter(
    (b, i) => blocs.findIndex((x) => x.titre === b.titre && x.texte === b.texte && x.portee === b.portee) === i,
  );

/** « Mes ventes par semaine au bar », puis « et en novembre ? » : l'endroit reste dit (C19-440). */
const ENDROIT_NOMME = / (?:en|au|a la|a l|a|de la|du) (?:terrasse|salle|bar|comptoir|livraison|emporter)(?= |$)/;
/** Les questions proposées sous la réponse, sans celles qui rediraient la même chose. */
function suitesProposees(e: Echange, { proches }: Cloture, p: Portee, lire: ReturnType<typeof lecteurDePeriode>) {
  const { ctx, vue, today, l, relative } = e;
  const { sujets, textePeriode, garde } = p;
  return uniquesTexte([
    ...(garde || relative ? [] : proches()).slice(0, l.incertain ? 2 : 1),
    ...sujets.flatMap((s) => SUITES[s] ?? []),
  ])
    .filter((q) => {
      const x = lireQuestion(q);
      if (x.texte === l.texte || x.intentions.some((i) => sujetPermis(ctx, vue.view, i) !== "oui")) return false;
      // « Et la semaine dernière ? » n'est pas une suite quand la réponse porte déjà sur la semaine dernière.
      const autre = x.intentions.length ? null : lirePeriode(x.texte, today);
      const lue = sujets[0] ? lire(textePeriode, sujets[0]) : null;
      return !autre || autre.entiere.from !== lue?.entiere.from || autre.entiere.to !== lue.entiere.to;
    })
    .slice(0, l.autres.length ? 4 : 3);
}

/** La question garde ses mots dans la suite de la conversation : « et le mois dernier ? » porte encore sur ce qu'ils précisaient. */
function seRedit(l: Echange["l"], gardes: Portee["sujets"], garde: string | null, classe: boolean, blocs: Bloc[]) {
  if (precise(l.texte)) return true;
  // « Et les espèces ? », puis « et en octobre ? » : encore les espèces.
  if (gardes.includes("paiements") && (paiementDemande(l.texte) !== null || paiementsMoisParMois(l.texte))) return true;
  if (garde) return false;
  return (
    classe ||
    // « Heures sup ce mois-ci », puis « et le mois dernier ? » : encore les heures sup, et non la masse salariale.
    (gardes.includes("personnel") && demandeHeuresSup(l.texte, true)) ||
    // « CA par mois », « ventes par canal », puis « et l'an dernier ? » : le même tableau (C19-442).
    gardes.includes("ventes_detail") ||
    // « Quel jour j'ai le meilleur ticket moyen ? », puis « et en novembre ? » : encore chaque jour (C19-449).
    (gardes.includes("couverts") && demandeTicketParJour(l.texte)) ||
    // « Charges par couvert », puis « et en octobre ? » : encore par couvert (C19-450).
    (gardes.some((x) => x === "charges" || x === "resultat" || x === "marge") &&
      /(?<= |^)par (?:couvert|client)s?(?= |$)/.test(l.texte)) ||
    (gardes.includes("couverts") && /(?<= |^)(?:par mois|mois par mois)(?= |$)/.test(l.texte)) ||
    // « Mes charges fixes », puis « et en octobre ? » : encore les charges fixes (C19-286).
    (gardes.includes("charges") && /(?<= |^)(?:fixes?|variables?)(?= |$)/.test(l.texte)) ||
    // « Résultat net en novembre », puis « et en octobre ? » : encore après l'impôt (C19-437).
    (gardes.includes("resultat") &&
      /(?<= |^)(?:(?:apres|avant|net d) (?:l )?impots?|impots? sur (?:les )?(?:benefices?|societes?))(?= |$)/.test(
        l.texte,
      )) ||
    // « TVA à 10 % en novembre », puis « et en octobre ? » : encore ce taux (C19-467).
    (gardes.includes("tva") && /(?<= |^)\d{1,2}(?:,\d)? ?(?:%|pour ?cent)/.test(l.texte)) ||
    // « Combien d'argent est sorti en novembre », puis « et en octobre ? » : encore les sorties, et non le solde (C19-327).
    (gardes.includes("tresorerie") && MOUVEMENTS.test(l.texte)) ||
    gardes.includes("prix_produit") ||
    blocs.some((b) => /^Horaires : /.test(b.titre))
  );
}

/** La période de la réponse d'avant, gardée pour « compare les deux » ou « combien ? ». */
function periodePrecedente(
  avant: Echange["avant"],
  { contre, reprend, textePeriode }: Portee,
  gardes: Portee["sujets"],
) {
  return avant?.periode &&
    reprend &&
    avant.periode !== textePeriode &&
    !contre &&
    avant.sujets.some((x) => gardes.includes(x))
    ? avant.periode
    : // « TVA du trimestre », « je la paie quand ? », puis « combien ? » : le trimestre reste connu (C19-398).
      gardes[0] === "echeances" && avant?.sujets.includes("tva")
      ? (avant.periode ?? null)
      : null;
}

/** « Combien on a fait samedi ? », puis « combien de clients ? » : encore samedi, et la réponse le dit. */
function direMemeMoment(lus: Bloc[]) {
  const [b] = lus;
  if (!b) return;
  lus[0] = {
    ...b,
    aSavoir: [...(b.aSavoir ?? []), "J'ai gardé la période de votre question d'avant. Pour une autre, dites-la."],
  };
}

/** Range les réponses, propose la suite et garde le contexte de la prochaine question. */
export function conclure(
  e: Echange,
  c: Cloture,
  p: Portee,
  blocs: Bloc[][],
  lire: ReturnType<typeof lecteurDePeriode>,
): Reponse {
  const { today, tousSites, motsEcrits, avant, rang, personnes, l, classe, compte, redite } = e;
  const { fin } = c;
  const { contre, sujets, reprend, textePeriode, garde, sites } = p;
  const suites = suitesProposees(e, c, p, lire);
  const gardes = sujets.filter((s) => !SANS_SUITE.has(s));
  // « Factures de la boucherie Léa » : un fournisseur, et non la personne.
  const noms = sujets.some((x) => SUR_UNE_PERSONNE.has(x)) ? (personnes?.cites.map((e) => e.firstName) ?? []) : [];
  const lus = direPremiers(
    // « Mes 3 plus gros fournisseurs », puis « combien ils représentent ? » : les trois restent demandés (C19-377).
    // « Top 3 des plats », puis « et les 3 derniers » : la question relue dit le nombre et le sens.
    / plus gros fournisseurs|^les \d+ plats les moins vendus/.test(e.suiteLue ?? "") ? e.suiteLue! : motsEcrits,
    direRang(
      // « Mon pire mois », puis « et le deuxième ? » : le rang se compte dans le sens de la question d'avant.
      / (?:pire|faible) /.test(e.suiteLue ?? "") ? e.suiteLue! : motsEcrits,
      direTendance(
        e.suiteLue ?? motsEcrits,
        direPaiement(motsEcrits, enBref(motsEcrits, sansDoublon(blocs.flat())).map(sansRedite)),
      ),
    ),
  );
  const lueIci = gardes[0] ? lire(textePeriode, gardes[0]) : null;
  const inegales = !!contre && !!lueIci && lueIci.nature !== "jour" && lirePeriode(contre, today)?.nature === "jour";
  if (inegales && lus[0])
    lus[0] = {
      ...lus[0],
      texte: `Je ne compare pas toute une période à une seule journée. ${lus[0].texte}`,
      certitude: lus[0].certitude === "sure" ? "partielle" : lus[0].certitude,
    };
  if (p.memeMoment) direMemeMoment(lus);
  // « Mon fournisseur de viande… », puis « de combien ? » : la question entière est reposée, la viande reste à signaler.
  const reposee = gardes[0] === "hausses" && e.suiteLue && e.suiteLue === avant?.derniere ? e.suiteLue : motsEcrits;
  return fin(signalerOublis(reposee, direAncienPrevu(motsEcrits, lus), noms), suites, {
    sujets: gardes,
    // Le 2 janvier, « compte rendu du mois » montre décembre : « et l'équipe ? » parle de décembre (C19-501).
    periode:
      lus[0]?.repond ??
      (textePeriode && gardes[0] ? periodeEcrite(textePeriode, lire(textePeriode, gardes[0])) : textePeriode),
    // « Prix du beurre », puis « chez qui ? » : le produit reste celui de la question d'avant.
    // « Planning de Yanis », puis « et la semaine prochaine ? » : la personne aussi.
    precision: compte
      ? phraseDuCalcul(compte) + (ENDROIT_NOMME.exec(l.texte)?.[0] ?? "")
      : seRedit(l, gardes, garde, classe !== null, blocs.flat())
        ? l.texte
        : garde,
    question: redite ?? (reprend && !l.intentions.length ? (avant!.question ?? null) : l.texte),
    etablissement: sites.length === 1 && tousSites.length > 1 ? sites[0]!.id : null,
    // Le classement garde ses deux périodes : « lequel est le pire ? », puis « et le meilleur ? ».
    periodeAvant: rang ? (avant?.periodeAvant ?? null) : periodePrecedente(avant, p, gardes),
    contre: contre ?? null,
  });
}
