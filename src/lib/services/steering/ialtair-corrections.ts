/** Les sujets qu'un mot seul ferait mal lire : l'ordre des règles compte, la dernière qui s'applique l'emporte. */

import { lireQuestion } from "@/lib/ialtair/intentions";
import { controlesDemandes } from "@/lib/ialtair/controles";
import { lirePeriode } from "@/lib/ialtair/periode";
import { stockDemande } from "@/lib/ialtair/filtres";
import {
  moisAClasser,
  moyenneParJour,
  paiementDemande,
  paiementsMoisParMois,
  demandeTicketParJour,
  demandeNouveaux,
  produitsQuiBougentDans,
  priseDemandee,
  demandeJoursDeCouverts,
  demandeCouvertsParJour,
  simulationDemandee,
} from "@/lib/ialtair/precision";
import * as finance from "@/lib/services/steering/ialtair-finance";
import * as calculs from "@/lib/services/steering/ialtair-calculs";
import { relireEcart } from "@/lib/ialtair/calculs";
import { QUEL_SITE, UN_PAR_SITE, LUS_ENSEMBLE, VENTES_FILTRABLES } from "@/lib/services/steering/ialtair-sujets";
import { separerComparaison } from "@/lib/services/steering/ialtair-sites";
import { compteDe } from "@/lib/services/steering/ialtair-base";
import { type Echange, type QuestionLue } from "@/lib/services/steering/ialtair-echange";

/** Marge, moyens de paiement et ticket : la mesure demandée, sans celles que les autres mots ajoutent. */
function margesEtMoyens(l: QuestionLue): QuestionLue {
  // « Marge moyenne par jour » : la marge seule, et non les ventes de chaque jour en plus (C19-423).
  if (l.intentions[0] === "marge" && !/(?<= |^)(?:ca|chiffre|ventes?|vend\w*)(?= |$)/.test(l.texte))
    l = { ...l, intentions: l.intentions.filter((x) => x !== "ventes_detail") };
  // « Combien d'espèces en moyenne par jour », « encaissements en espèces par mois » : ce moyen de paiement seul (C19-446).
  if (
    l.intentions.includes("paiements") &&
    paiementDemande(l.texte) &&
    (paiementsMoisParMois(l.texte) || moyenneParJour(l.texte)) &&
    !/(?<= |^)(?:ca|chiffre|ventes?|vend\w*|couverts?|ticket moyen|panier)(?= |$)/.test(l.texte) &&
    l.intentions.every((x) => ["paiements", "ventes_detail", "ca", "couverts"].includes(x))
  )
    l = { ...l, intentions: ["paiements"], autres: [], devine: false };
  // « Quel jour j'ai le meilleur ticket moyen ? » : le ticket de chaque jour, et non les ventes (C19-449).
  if (demandeTicketParJour(l.texte)) l = { ...l, intentions: ["couverts"], autres: [], devine: false };
  // « Marge brute par couvert » : la marge, et non le résultat après toutes les charges (C19-451).
  if (
    /(?<= |^)marges?(?: brutes?)? (?:moyenne )?par (?:couvert|client)s?(?= |$)/.test(l.texte) &&
    l.intentions[0] === "resultat"
  )
    l = { ...l, intentions: ["marge"], autres: [], devine: false };
  // « Charges par couvert » : le coût d'un couvert seul, sans le nombre de couverts en plus (C19-450).
  if (
    l.intentions.length === 2 &&
    l.intentions.includes("couverts") &&
    l.intentions.includes("charges") &&
    /(?<= |^)(?:charges?|depenses?|couts?|frais|loyers?|electricite|energie|gaz|assurances?)(?: \w+){0,2} par (?:couvert|client)(?= |$)/.test(
      l.texte,
    )
  )
    l = { ...l, intentions: ["charges"], autres: [] };
  return l;
}

/** Équipe, résultat, prévision et banque. */
function argentEtEquipe(l: QuestionLue, today: string): QuestionLue {
  // « Combien de nouveaux salariés cette année » : les arrivées, et non la masse salariale.
  if (demandeNouveaux(l.texte) && l.intentions[0] === "personnel")
    l = { ...l, intentions: ["equipe_jour"], autres: [], devine: false };
  // « Résultat de novembre sans le loyer » : le résultat, ce poste remis, et non le loyer.
  if (finance.resultatSansPoste(l.texte)) l = { ...l, intentions: ["resultat"], autres: [], devine: false };
  else if (
    /^(?:(?:mes|les|total des|quelles sont mes) )?(?:charges|depenses|frais) (?!fixes|variables)/.test(l.texte) &&
    finance.posteRetire(l.texte)
  )
    l = { ...l, intentions: ["charges"], autres: [], devine: false };
  // « Quel jour sera le plus fort la semaine prochaine ? » : la prévision de chaque jour.
  if (
    finance.QUEL_JOUR_SERA.test(l.texte) &&
    (/(?<= |^)(?:sera|seront|va etre|vont etre)(?= |$)/.test(l.texte) ||
      (lirePeriode(l.texte, today)?.entiere.from ?? "") > today)
  )
    l = { ...l, intentions: ["prevision_ca"], autres: [], devine: false };
  // « Rentrées d'argent prévues » : la banque, et non les ventes.
  if (finance.RENTREES_PREVUES.test(l.texte)) l = { ...l, intentions: ["tresorerie"], autres: [], devine: false };
  // « Combien j'ai versé à l'URSSAF » : ce qui est parti de la banque, et non les prochaines échéances ;
  // « remises CB de novembre » : l'argent des cartes arrivé en banque, et non les ventes payées par carte.
  if (
    /^(?:quel (?:est|etait) )?(?:les |mes |le |mon )?(?:derniers? )?prelevements? (?:de l |des |d )?(?:urssaf|impots?)(?= |$)|^operations bancaires remises cartes(?= |$)/.test(
      l.texte,
    )
  )
    l = { ...l, intentions: ["tresorerie"], autres: [], devine: false };
  return l;
}

/** Produits, jours, couverts et comparaisons : ce que la tournure faisait lire comme le CA, ou l'inverse. */
function ventesEtCouverts(l: QuestionLue, today: string): QuestionLue {
  // « Quel plat est en baisse ? » : ses ventes comparées à celles d'avant, et non sa marge.
  const bougent = produitsQuiBougentDans(l.texte) ?? priseDemandee(l.texte);
  if (bougent) l = { ...l, intentions: ["meilleures_ventes"], autres: [], devine: false };
  // « Quel mois j'ai le moins vendu ? » : un classement de mois ou de jours, et non de produits.
  if (
    /^quel (?:jour|mois) (?!.*(?<= )(?:de|des|du) (?:plat|dessert|produit|boisson|vin|cafe)s?(?= |$)).*moins (?:bien )?vendu$|^quel (?:jour|mois) .*moins (?:bien )?vendu (?:en|cette|ce|depuis|de|l) /.test(
      l.texte,
    )
  )
    l = { ...l, intentions: ["ventes_detail"], autres: [], devine: false };
  // « Le résultat de novembre par rapport à l'an dernier » : le résultat, que la comparaison faisait lire comme le CA.
  if (l.intentions[0] === "ca" && !/(?<= |^)(?:ca|chiffres?|ventes?|vendu\w*|recettes?)(?= |$)/.test(l.texte)) {
    const { principal, contre } = separerComparaison(l.texte);
    const sans = contre && lirePeriode(contre, today) ? lireQuestion(principal) : null;
    if (sans?.intentions.length && !sans.devine && !["ca", "objectif"].includes(sans.intentions[0]!))
      l = { ...l, intentions: sans.intentions, autres: sans.autres };
  }
  // « Quel jour j'ai le plus de couverts ? », « couverts par jour » : des couverts, sans les ventes en plus.
  if (
    (demandeJoursDeCouverts(l.texte) || demandeCouvertsParJour(l.texte)) &&
    l.intentions.some((x) => x === "couverts" || x === "ventes_detail" || x === "ca") &&
    l.intentions.every((x) => ["couverts", "ventes_detail", "ca"].includes(x))
  )
    l = { ...l, intentions: ["couverts"], autres: [], devine: false };
  // « Combien je fais en moyenne les jours de semaine » : le CA, tant qu'aucun client n'est nommé.
  if (
    l.intentions[0] === "couverts" &&
    /(?<= |^)(?:je|on|nous) (?:fais|fait|faisons)(?= |$)/.test(l.texte) &&
    !/(?<= |^)(?:couverts?|clients?|personnes?|monde|ticket|panier|tickets|paniers)(?= |$)/.test(l.texte)
  )
    l = { ...l, intentions: ["ca"] };
  // « À ce rythme je finis à combien ? » : la fin du mois en cours.
  if (/(?<= |^)(?:a ce rythme|(?:ca|je|on) continue comme ca)(?= |$)/.test(l.texte) && !lirePeriode(l.texte, today))
    l = { ...l, texte: "prevision du ca de ce mois ci", intentions: ["prevision_ca"], devine: false };
  // « Top 3 des fournisseurs » : les achats, et non un produit vendu.
  if (/(?<= |^)(?:top(?: \d+)?|classement) (?:de |des |de mes |mes )?fournisseurs(?= |$)/.test(l.texte))
    l = {
      ...l,
      texte: l.texte.replace(
        /(?<= |^)(?:top(?: \d+)?|classement) (?:de |des |de mes |mes )?fournisseurs(?= |$)/,
        "achats",
      ),
      intentions: ["achats"],
      devine: false,
    };
  return l;
}

/** Le sujet corrigé par la tournure de la question. */
export function corrigerSujet(l: QuestionLue, today: string): Pick<Echange, "l" | "classe"> {
  // « La différence entre novembre et octobre » : deux périodes comparées, et non onze mois additionnés.
  const ecart = relireEcart(l.texte, today);
  if (ecart !== l.texte) l = { ...l, texte: ecart, ...(l.intentions.length ? {} : { intentions: ["ca" as const] }) };
  // « Quel mois j'ai eu le plus de charges ? » : les charges, et non les ventes de chaque mois.
  const classe = moisAClasser(l.texte);
  if (classe) l = { ...l, intentions: [classe.sujet], autres: [], devine: false };
  l = margesEtMoyens(l);
  l = argentEtEquipe(l, today);
  l = ventesEtCouverts(l, today);
  return { l, classe };
}

/** Une personne de l'équipe est nommée : son planning, son arrivée, son contrat ou son établissement. */
function surUnePersonne(l: QuestionLue, today: string, suite: boolean): QuestionLue {
  // « Yanis et Lou travaillent samedi ? » : deux noms et une date suffisent, même sans mot connu.
  if (
    !l.intentions.length &&
    !suite &&
    (lirePeriode(l.texte, today) || /(?<= |^)(?:travail|boss|plannings?|horaires?|shifts?)/.test(l.texte))
  )
    l = { ...l, intentions: ["equipe_jour"], devine: false };
  // « Quand Camille est arrivée ? » : son entrée dans l'équipe, et non une livraison.
  if (
    /^(?:depuis quand|quand)(?= )/.test(l.texte) &&
    /(?<= |^)(?:arrivee?|embauchee?|entree?|la|commence)(?: ici)?$/.test(l.texte)
  )
    l = { ...l, texte: `anciennete ${l.texte}`, intentions: ["equipe_jour"], devine: false };
  // « Contrat d'Alex » : son contrat, et non sa fiche.
  if (!l.intentions.length && /(?<= |^)(?:contrats?|cdd|cdi)(?= |$)/.test(l.texte))
    l = { ...l, intentions: ["documents"], devine: false };
  // « Camille est dans quel restaurant ? » : son établissement, et non le CA de chacun.
  if (
    /(?<= |^)(?:est|travaille|bosse) (?:dans|a) quel(?:le)? (?:restaurant|etablissement|site|adresse)(?= |$)/.test(
      l.texte,
    )
  )
    l = { ...l, intentions: [], autres: [], devine: false };
  return l;
}

/** « Quel restaurant a le plus de… » : ce qui est compté, et non le CA de chacun. */
function quelRestaurant(l: QuestionLue): QuestionLue {
  // « Quel restaurant a la plus grosse masse salariale ? » : la masse salariale de chacun, et non leur CA.
  const autreQueCa =
    l.intentions[0] === "ca" && QUEL_SITE.test(l.texte)
      ? lireQuestion(l.texte.replace(QUEL_SITE, " ")).intentions.find(
          (x) => (UN_PAR_SITE.has(x) || LUS_ENSEMBLE.has(x)) && !VENTES_FILTRABLES.has(x),
        )
      : undefined;
  if (autreQueCa) l = { ...l, intentions: [autreQueCa], devine: false };
  // « Quel restaurant a le plus de retards ? » : les retards, et non le CA de chacun.
  if (l.intentions[0] === "ca" && QUEL_SITE.test(l.texte)) {
    if (/(?<= |^)retards?(?= |$)/.test(l.texte)) l = { ...l, intentions: ["retards"], devine: false };
    else if (/(?<= |^)stocks?(?= |$)/.test(l.texte)) l = { ...l, intentions: ["stock"], devine: false };
  }
  // « Quel restaurant a le plus gros stock ? » : la valeur du stock de chacun, et non ses ruptures.
  if (
    l.intentions[0] === "stock" &&
    QUEL_SITE.test(l.texte) &&
    /(?<= |^)(?:plus|moins)(?= |$)/.test(l.texte) &&
    !stockDemande(l.texte)
  )
    l = { ...l, texte: "combien vaut mon stock par restaurant" };
  return l;
}

/** Le sujet corrigé par le calcul demandé, les personnes et les établissements nommés. */
export function corrigerSelonNoms(
  e: Pick<Echange, "today" | "avant" | "personnes" | "rel" | "site" | "l">,
): Pick<Echange, "l" | "compte"> {
  const { today, avant, personnes, rel, site } = e;
  let l = e.l;
  // Une suite reprend la période de la réponse d'avant : « et la marge ? » après six mois de masse salariale.
  const periodeDuCalcul =
    lirePeriode(l.texte, today) ?? (rel && avant?.periode ? lirePeriode(avant.periode, today) : null);
  const compte = compteDe(l.texte, today, periodeDuCalcul);
  if (compte) l = { ...l, intentions: [calculs.sujetDuCalcul(compte)], devine: false };
  // « Prochain contrôle du gaz ? » : le registre de sécurité, et non les charges de gaz (C06-127).
  if (!compte && controlesDemandes(l.texte)) l = { ...l, intentions: ["documents"], devine: false };
  if (personnes?.cites.length) l = surUnePersonne(l, today, !!rel || (!!avant && !!l.suite));
  l = quelRestaurant(l);
  // « Camille finit à quelle heure ? » : l'heure d'une personne, et non celle des ventes.
  if (
    personnes?.cites.length &&
    ["ventes_detail", "ca"].includes(l.intentions[0]!) &&
    /(?<= |^)(?:commence|finit|termine|arrive|part|embauche|debauche)(?= |$)/.test(l.texte)
  )
    l = { ...l, intentions: ["equipe_jour"], devine: false };
  // « Le café ou la brasserie, lequel marche le mieux ? » : leurs ventes.
  if (site.plusieurs && (!l.intentions.length || /(?<= |^)(?:lequel|laquelle|lesquels)(?= |$)/.test(l.texte)))
    l = { ...l, intentions: ["ca"], devine: false };
  // « Si je monte l'entrecôte de 2 euros » : la simulation de ce prix, et non la carte ou la rentabilité.
  if (simulationDemandee(l.texte)?.genre === "prix_plat") l = { ...l, intentions: ["ca"], devine: false };
  // « Si j'ai 10 couverts de plus par jour » : la simulation seule, sans les ventes par jour de la semaine.
  if (l.intentions.length > 1 && ["ca", "couverts"].includes(l.intentions[0]!) && simulationDemandee(l.texte))
    l = { ...l, intentions: l.intentions.slice(0, 1) };
  return { l, compte };
}
