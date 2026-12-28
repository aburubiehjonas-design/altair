/**
 * Une question ramenée à une tournure connue d'après ses mots, et non d'après une phrase apprise (audit 360°, CA15-38) :
 * « un frigo a dépassé la limite », « des soucis de froid », « quel frigo est trop chaud » parlent tous des relevés.
 */
import { mot, PRODUIT, MOIS, quand, avec, jours } from "./quotidien/mots";
import { relireQuotidien } from "./quotidien";
import { relireTournures } from "./familles-regles";

const FROID = mot("frigos?|refrigerateurs?|congelateurs?|chambres? froides?|chaine du froid|(?:de |du )froid");

/** Un autre sujet qui cite un frigo : la panne, l'achat, le ménage, la règle, un contrôle à faire. */
const PAS_LES_DEGRES = mot(
  "garanties?|age|marques?|modeles?|install\\w*|remarche\\w*|serie|devis|releves?|controles?|nettoy\\w*|lave\\w*|laver|degivr\\w*|combien|degres?|oubli\\w*|manqu\\w*|pannes?|marche(?:nt)? (?:pas|plus)|casse\\w*|repar\\w*|entretien|revision|maintenance|prix|coute\\w*|achet\\w*|garder|conserver|stocker|ranger|legale?|doit|dois|obligatoire|dehors|repas|plats?|que faire|quoi faire|temperatures?|menage|vide\\w*|reste\\w*|(?:a |de )?moins \\d+|(?:est|affiche|indique|monte)(?: a)? \\d+",
);

/** « Combien de fois un frigo a dépassé la limite » : encore les degrés relevés. */
const HORS_LIMITES = mot("(?:depasse\\w*|hors|au dessus) (?:de )?(?:la |les |des |du |le )?(?:limites?|normes?|seuil)");

/** « Le frigo du bar » : cet appareil ; « quel frigo », « la chaîne du froid » : tous. */
const appareil = (texte: string) => {
  const m =
    /(?<= |^)(?:le|la|mon|ma|du) ((?:frigo|refrigerateur|congelateur|chambre froide)(?: (?:du|de la|de l|des) \w+| \d+)?)(?= |$)/.exec(
      texte,
    );
  return m ? `temperature du ${m[1]}` : "temperatures relevees";
};

const FAIBLE = mot("moins|pire|mal|plus (?:calme|faible)");

/** « Je vends plus de vin que de bière ? », « compare le vin et la bière » : les deux produits, chacun avec ses ventes. */
export function deuxProduits(texte: string): [string, string, string] | null {
  const m =
    new RegExp(
      `^(?:est ce que |est ce qu )?(?:je |on |nous )(?:vends?|vendons|fais|fait|sers|sert) (?:plus|moins|autant) (?:de |d )?(${PRODUIT}) (?:que|qu|ou) (?:de |d |les? |la |des )?(${PRODUIT})(?= |$)`,
    ).exec(texte) ??
    // « La formule midi marche mieux que le plat du soir ? », « le café se vend plus que le vin ? »
    new RegExp(
      `^(?:est ce que |est ce qu )?(?:le |la |les |l |mon |ma |mes )?(${PRODUIT}) (?:se )?(?:vend\\w*|marche\\w*|part\\w*|sort\\w*|rapporte\\w*|cartonne\\w*)(?: (?:il|elle|ils|elles))? (?:plus|moins|mieux|autant|aussi bien) (?:que|qu) (?:de |d )?(?:le |la |les |l |mon |ma |mes )?(${PRODUIT})(?= |$)`,
    ).exec(texte) ??
    // « Formule midi ou plat du soir en novembre ? » : rien d'autre que les deux produits et une période.
    new RegExp(
      `^(?:le |la |les |l )?(${PRODUIT}) ou (?:le |la |les |l )?(${PRODUIT})(?: (?:en (?:${MOIS})(?: 20\\d\\d)?|ce mois(?: ci)?|cette semaine|cette annee|le mois dernier|la semaine derniere))?$`,
    ).exec(texte) ??
    // « Entre le café et le vin, lequel rapporte le plus ? », « le vin ou le café, qu'est-ce qui se vend le plus ? »
    new RegExp(
      `^(?:entre )?(?:le |la |les |l |mon |ma |mes )?(${PRODUIT}) (?:et|ou) (?:le |la |les |l |mon |ma |mes )?(${PRODUIT}) (?:lequel|laquelle|lesquels|qu est ce qui|qui|c est quoi|quel est) (?=.*(?:plus|moins|mieux))(?:.*(?<= ))?(?:vend\\w*|marche\\w*|rapporte\\w*|part\\w*|sort\\w*|plait|vendue?)(?= |$)`,
    ).exec(texte) ??
    new RegExp(
      `^(?:lequel|laquelle|qu est ce qui) (?:se )?(?:vend|marche|rapporte|part|sort|plait) (?:le )?(?:plus|moins|mieux) (?:entre )?(?:le |la |les |l )?(${PRODUIT}) (?:et|ou) (?:le |la |les |l )?(${PRODUIT})(?= |$)`,
    ).exec(texte) ??
    new RegExp(
      `^(?:compare|comparer|comparaison|difference)(?: moi)?(?: (?:entre|ventes?|de|des|d))* (?:le |la |les |l )?(${PRODUIT}) (?:et|avec|a|contre|ou) (?:de |d |le |la |les |l |des )?(${PRODUIT})(?= |$)`,
    ).exec(texte);
  return m && m[1] !== m[2] ? [m[1]!, m[2]!, quand(texte)] : null;
}

/** « Combien d'argent entre et sort cette semaine ? » : sa période, ou `null` si la question ne demande pas les deux sens. */
export function entreesEtSorties(texte: string): string | null {
  const m =
    /^(?:combien d argent (?:va )?|(?:l |mon )argent qui |(?:les |mes )?)(?:(?:r?entre\w*|r?entrees?) et (?:qui )?(?:ressort|sort\w*)|sort\w* et (?:qui )?r?entre\w*)(?: d argent)?(?: (.+))?$/.exec(
      texte,
    );
  return m ? (m[1] ?? "") : null;
}

/** « Je voudrais savoir si… », « dis-moi si… » : la question vient après. */
const POLITESSE =
  /^(?:(?:je|on) (?:voudrais|voudrait|veux|voulais|aimerais|aimerait|souhaite) savoir|dis moi|tu peux me dire|peux tu me dire|j aimerais bien savoir) (?:si |s )(?=\w)/;

/** « Décembre est meilleur que novembre ? » : les ventes des deux mois. */
const MOIS_CONTRE_MOIS = new RegExp(
  `^(?:est ce que )?(?:le mois de )?((?:${MOIS})(?: 20\\d\\d)?) (?:est|a ete|etait|marche|a marche|fait|a fait)(?: t)?(?: il)? (?:meilleur|mieux|plus fort|moins bon|pire|plus calme|moins fort) (?:que|qu) (?:le mois de )?((?:${MOIS})(?: 20\\d\\d)?)$`,
);

/** « 2026 est meilleure que 2025 ? » : les deux années (C15-899). */
const UNE_ANNEE = "(?:l annee )?20\\d\\d|cette annee|l annee (?:derniere|passee)|l an (?:dernier|passe)";
const ANNEE_CONTRE_ANNEE = new RegExp(
  `^(?:est ce que )?(${UNE_ANNEE}) (?:est|a ete|etait|sera|marche|a marche|fait|a fait)(?: t)?(?: elle| il)? (?:une )?(?:meilleure?|mieux|plus (?:fort|forte|bonne?)|moins (?:bonne?|forte?|bien)|pire)(?: annee)? (?:que|qu) (${UNE_ANNEE})$`,
);

/** « Lequel est le meilleur entre novembre et décembre ? », « quel mois a le mieux marché, novembre ou décembre ? » */
const LEQUEL_DES_MOIS = new RegExp(
  `^(?:lequel|quel mois) (?:est |a ete |etait |a |marche )?(?:le )?(?:plus |moins )?(?:meilleur|mieux|bon|fort|pire|calme)(?: marche)? (?:entre )?((?:${MOIS})(?: 20\\d\\d)?) (?:et|ou) ((?:${MOIS})(?: 20\\d\\d)?)$`,
);

/** « Entre novembre et décembre, lequel est le meilleur ? », « novembre ou décembre, quel mois a été le plus calme ? » */
const DE_CES_MOIS_LEQUEL = new RegExp(
  `^(?:entre )?((?:${MOIS})(?: 20\\d\\d)?) (?:et|ou) ((?:${MOIS})(?: 20\\d\\d)?) (?:lequel|quel mois|c est quoi|quel est)(?: des deux)?(?: (?:est|a ete|etait|a|marche|fait))?(?: le)?(?: (?:plus|moins|mois))?(?: (?:meilleure?|mieux|bon|fort|pire|calme|vendu|marche))*$`,
);

/** Deux mois, deux années ou une suite de mois à comparer. */
function relirePeriodes(texte: string): string | null {
  const mois = MOIS_CONTRE_MOIS.exec(texte);
  if (mois) return `compare ${mois[1]} et ${mois[2]}`;
  const annees = ANNEE_CONTRE_ANNEE.exec(texte);
  if (annees) return `compare ${annees[1]} et ${annees[2]}`;
  // « Entre octobre et décembre, quel mois a le mieux marché ? » : novembre compte aussi (CA15-136).
  const entre = /^entre .* quel mois(?= |$)/.test(texte)
    ? DE_CES_MOIS_LEQUEL.exec(texte)
    : new RegExp(`^quel mois .+ entre (${MOIS}) et (${MOIS})$`).exec(texte);
  if (entre) {
    const rang = (x: string) => MOIS.split("|").indexOf(x.split(" ")[0]!);
    if ((rang(entre[2]!) - rang(entre[1]!) + 12) % 12 > 1)
      return `quel est le meilleur mois de ${entre[1]} a ${entre[2]}`;
  }
  const lequel = LEQUEL_DES_MOIS.exec(texte) ?? DE_CES_MOIS_LEQUEL.exec(texte);
  if (lequel) return `compare ${lequel[1]} et ${lequel[2]}`;
  return null;
}

/** Le jour où un produit se vend le mieux, ou sa part dans les ventes. */
function relireJourOuPart(texte: string): string | null {
  // « Le vin se vend mieux quel jour ? », « quel jour de la semaine marche le mieux pour les formules ? »
  const jour = new RegExp(
    `^(?=.*(?<= |^)quels? jours?(?= |$))(?=.*(?<= |^)(?:mieux|meilleure?|plus|moins|pire)(?= |$)).*(?<= |^)(?:le |la |les |l |mes |mon |de |des |du |d )(${PRODUIT})(?= |$)`,
  ).exec(texte)?.[1];
  if (jour && !mot("commander|livr\\w*|rentables?|marge|gagne|prix").test(texte))
    return avec(`quel jour on vend le ${FAIBLE.test(texte) ? "moins" : "plus"} de ${jour}`, texte);

  // « Quelle part de mon chiffre vient du café ? », « les desserts pèsent combien dans mes ventes ? »
  const part =
    new RegExp(
      `^(?:quelle part|quel pourcentage|combien|quelle proportion) .*(?:ca|chiffre(?: d affaires)?|ventes) .*?(?:vien(?:t|nent)|provien(?:t|nent)|represente(?:nt)?|est fait(?:e)?|c est) (?:par |avec )?(?:du |des |de la |de l |de |le |la |les |l )?(${PRODUIT})(?= |$)`,
    ).exec(texte)?.[1] ??
    new RegExp(
      `^(?:le |la |les |l )?(${PRODUIT}) (?:c est |ca )?(?:pese(?:nt)?|represente(?:nt)?|fait|font) (?:combien|quelle part|quel pourcentage) (?:dans |de |du |sur )(?:mes |mon |le |les )?(?:ca|chiffre|ventes|recettes)`,
    ).exec(texte)?.[1];
  // « Combien pèse le vin dans mes ventes ? »
  const poids = new RegExp(
    `^combien (?:pese(?:nt)?|represente(?:nt)?|font|fait) (?:le |la |les |l )?(${PRODUIT}) (?:dans|sur|de) (?:mes |mon |le |les )?(?:ca|chiffre|ventes|recettes)`,
  ).exec(texte)?.[1];
  if (poids) return avec(`part de ${poids} dans le ca`, texte);
  if (part) return avec(`part de ${part} dans le ca`, texte);

  return null;
}

/** « Compare le café entre novembre et octobre » : les ventes de ce produit. */
function relireComparaison(texte: string): string | null {
  const compare = new RegExp(
    `^(?:compare|comparer|comparaison)(?: moi)? (?:le |la |les |l |du |des |de )(${PRODUIT}) (.+)$`,
  ).exec(texte);
  const deuxMois =
    compare &&
    new RegExp(
      `^(?:de |d |en )?((?:${MOIS})(?: 20\\d\\d)?) (?:et|avec|a) (?:de |d |en )?((?:${MOIS})(?: 20\\d\\d)?)$`,
    ).exec(compare[2]!);
  if (deuxMois) return `difference ventes de ${compare[1]} entre ${deuxMois[1]} et ${deuxMois[2]}`;
  if (compare) return `difference ventes de ${compare[1]} ${compare[2]}`;

  return null;
}

export function relireFamille(ecrit: string): string {
  const texte = ecrit
    .replace(POLITESSE, "")
    // « Un client demande si le tiramisu contient des noix » : la question du client est celle à lire.
    .replace(
      /^(?:j ai |il y a )?(?:un|une|des|mon|ma) clien(?:ts?|tes?) (?:qui )?(?:me |nous )?demande(?:nt)? (?=(?:si|s|quels?|quelles?) )(?:si |s )?/,
      "",
    );
  const periodes = relirePeriodes(texte);
  if (periodes) return periodes;
  const quotidien = relireQuotidien(texte);
  if (quotidien) return quotidien;

  // « Coupure de courant, les frigos sont bons ? » : le dernier relevé date d'avant.
  if (
    FROID.test(texte) &&
    !/(?<= |^)(?:coupures?|panne (?:de|d) (?:courant|electricite))(?= |$)/.test(texte) &&
    (!PAS_LES_DEGRES.test(texte) || HORS_LIMITES.test(texte))
  )
    return `${appareil(texte)} ${jours(texte) || quand(texte) || (mot("problemes?|soucis?|alertes?").test(texte) ? "des 7 derniers jours" : "")}`.trim();

  return relireJourOuPart(texte) ?? relireComparaison(texte) ?? relireTournures(texte);
}
