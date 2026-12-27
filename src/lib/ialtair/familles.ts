/**
 * Une question ramenée à une tournure connue d'après ses mots, et non d'après une phrase apprise (audit 360°, CA15-38) :
 * « un frigo a dépassé la limite », « des soucis de froid », « quel frigo est trop chaud » parlent tous des relevés.
 */
import { mot, PRODUIT, MOIS, quand, avec, jours } from "./quotidien/mots";
import { relireQuotidien } from "./quotidien";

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

export function relireFamille(ecrit: string): string {
  const texte = ecrit
    .replace(POLITESSE, "")
    // « Un client demande si le tiramisu contient des noix » : la question du client est celle à lire.
    .replace(
      /^(?:j ai |il y a )?(?:un|une|des|mon|ma) clien(?:ts?|tes?) (?:qui )?(?:me |nous )?demande(?:nt)? (?=(?:si|s|quels?|quelles?) )(?:si |s )?/,
      "",
    );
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
  const quotidien = relireQuotidien(texte);
  if (quotidien) return quotidien;

  // « Coupure de courant, les frigos sont bons ? » : le dernier relevé date d'avant.
  if (
    FROID.test(texte) &&
    !/(?<= |^)(?:coupures?|panne (?:de|d) (?:courant|electricite))(?= |$)/.test(texte) &&
    (!PAS_LES_DEGRES.test(texte) || HORS_LIMITES.test(texte))
  )
    return `${appareil(texte)} ${jours(texte) || quand(texte) || (mot("problemes?|soucis?|alertes?").test(texte) ? "des 7 derniers jours" : "")}`.trim();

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

  // « Compare le café entre novembre et octobre » : les ventes de ce produit.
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

  return (
    texte
      // « Si je sers 8 formules de plus », « 8 cafés de plus par jour, ça rapporte combien ? »
      .replace(
        /^((?:et )?si (?:je |on |nous )?)(?:sers|sert|servais|servait|servions|sors|sort|fais|ajoute|passe a) (?=\d+ [a-z]{3,})/,
        "$1vends ",
      )
      .replace(
        /^(?:combien (?:me |ca |nous )?(?:rapporte\w*|fer(?:ait|aient)|fait|font) )?(\d+ (?!euros?|couverts?|clients?|personnes?|heures?|jours?|pour|tickets?|points?)[a-z]{3,}(?: [a-z]+){0,2} (?:de|en) (?:plus|moins)(?: (?:par|chaque) (?:jour|semaine|mois))?)(?: (?:ca |cela )?(?:me |nous )?(?:rapporte\w*|fait|ferait|donne) (?:combien|quoi))?$/,
        "si je vends $1",
      )
      // « Si j'ajoute 5 cocktails par soir »
      .replace(
        /^((?:et )?si (?:je |j |on |nous )?)(?:ajout\w*|rajout\w*|vends? encore) (\d+ [a-z]{3,}(?: [a-z]+){0,2}?)(?: (?:de|en) plus)? (?:par|chaque) (jour|soir|midi|service|semaine|mois)$/,
        (_, d: string, x: string, p: string) =>
          `${d.replace(/(?<= )j $/, "je ")}vends ${x} de plus par ${/semaine|mois/.test(p) ? p : "jour"}`,
      )
      // « Je veux m'acheter un piano à 12 000 € » : ce qu'il resterait en banque.
      .replace(
        /^(?:est ce que )?(?:je |on |nous )(?:veux|veut|voudrais|voudrait|aimerais|pense|compte) (?:m |nous )?(?:acheter|investir|depenser|changer|payer) ((?:\w+ ){0,6}\d{3,7})(?: ?(?:€|euros?))?(?: .*)?$/,
        "est ce que je peux acheter $1 euros",
      )
      // « Est-ce qu'on ouvre le 1er janvier ? », « quels jours on ferme en janvier ? »
      .replace(
        /^(?:est ce que |est ce qu )?(?:on |je |nous )(?:ouvre|ferme|ouvrons|fermons|travaille)s? (?=(?:le \d{1,2}(?:er)?(?: [a-z]{3,})?|demain|a noel|(?:lun|mar|mercre|jeu|vendre|same)di|dimanche)(?: prochain)?$)/,
        "prevision fermeture ",
      )
      .replace(
        /^quels? jours? (?:est ce qu )?(?:on |je |nous )(?:est |sera |serons |sommes )?(?:ferme|fermes|fermons)(?: (en \w+|cette semaine|la semaine prochaine|le mois prochain|ce mois(?: ci)?))?$/,
        (_, q?: string) => `prevision fermeture ${q ?? "des 30 prochains jours"}`,
      )
      // « Mes achats alimentaires » : la nourriture, et non un fournisseur de ce nom.
      .replace(
        /^(?:quels? (?:sont )?)?(?:mes |les |nos )?(?:achats?|depenses?|factures?) alimentaires?( (?:de|d)(?= ))?(?= |$)/,
        (_, de?: string) => `combien j ai depense en nourriture${de ? " en" : ""}`,
      )
      // « Couverts de novembre 2025 » : ceux qui ont été servis, et non une prévision.
      .replace(
        new RegExp(`^(?:les |mes |nos )?couverts (?:de |d |en |du mois de |du mois d )(?=(?:${MOIS})(?= |$))`),
        "combien de couverts en ",
      )
      // « Quelle charge a le plus baissé ? »
      .replace(
        /^(?:quelles?|la|les) (?:est la |sont les )?(charges?|depenses?|frais) (?:qui )?(?:a|ont|est|sont) (?:le )?(?:plus )?(baisse|diminue|recule|augmente|monte|grimpe|explose|derape|flambe)\w*(?= |$)/,
        (_, __, v: string) => `quelles charges ont ${/^(?:explose|derape|flambe)/.test(v) ? "augmente" : v}`,
      )
      .replace(
        /^(?:mes |les )?(?:charges?|depenses?|frais) (?:qui (?:montent|augmentent)|en hausse)(?= |$)/,
        "quelles charges ont augmente",
      )
      .replace(
        /^(?:mes |les )?(?:charges?|depenses?|frais) (?:qui (?:baissent|diminuent)|en baisse)(?= |$)/,
        "quelles charges ont baisse",
      )
      // « Quelles pannes sont ouvertes ? », « il y a des pannes ? »
      .replace(
        /^(?:est ce qu |est ce que )?(?:quelles?|combien de|il y a (?:des|une)|y a t il (?:des|une)|j ai (?:des|une)) pannes?(?: (?:sont|est|reste\w*|encore|toujours|ouvertes?|en cours|non reparees?|actuellement|en ce moment))*$/,
        "materiel en panne",
      )
      // « Quel plat me rapporte le plus d'argent ? » : la marge des plats, et non l'argent en banque.
      .replace(
        /^(?:quels? (?:est le |sont les )?|le |les )plats? (?:qui )?(?:me |nous )?rapporte(?:nt)? le plus(?: d argent)?$/,
        "quel plat rapporte le plus",
      )
      // « Les ventes de décembre par semaine »
      .replace(
        new RegExp(`^(?:les |mes |nos )?(?:ventes?|ca|chiffre d affaires) (?:de |d |en )(${MOIS}) par semaine$`),
        "ventes par semaine en $1",
      )
      .replace(
        /^(?:a partir de|a) quelle heure (?:est ce que )?(?:je suis|on est|je deviens|on devient) rentable(?: (?:le|la|dans la) (?:jour|journee))?$/,
        "seuil de rentabilite par jour",
      )
      // « Coût des réparations » : la charge d'entretien, et non le coût des marchandises.
      .replace(
        /^(?:le |mon |mes |quel est le )?(?:cout|depenses?|montant|budget) (?:des |de |de la |d |en )(?:mes |nos )?(?:reparations?|depannages?)(?= |$)|^combien (?:j ai |on a )?(?:depense|paye|mis) (?:en|pour|dans) (?:les |des |mes )?(?:reparations?|depannages?)(?= |$)/,
        "combien m ont coute les reparations",
      )
      // « On a fermé trois jours en août, on a perdu combien ? » : la même estimation, pour une fermeture passée.
      .replace(
        /^(?:on a|j ai|nous avons) ferme (.*(?:jours?|semaines?|mois)(?: .+)?) (?:on a|j ai|nous avons|ca (?:m |nous )?a) (?:perdu|coute) combien$/,
        "si je ferme $1 je perds combien",
      )
      // « Le midi en semaine, ça tourne comment ? » : les ventes de chaque midi, et non le compte rendu.
      .replace(
        /^(?:et )?(?:le |les |ce )?(midi|soir)s? (?:en semaine |de (?:la )?semaine )(?:ca )?(?:tourne|marche|donne|se passe|fait)(?:nt)? (?:comment|combien|quoi|bien)$|^comment (?:ca )?(?:tourne|marche|se passe) (?:le |les )?(midi|soir)s? (?:en|de la|la) semaine$/,
        (_, a?: string, b?: string) => `quel ${a ?? b} marche le mieux`,
      )
      // « J'ai combien de sous de côté ? » : le solde en banque.
      .replace(
        /^(?:j ai |on a |il (?:me |nous )?reste |il y a )?combien (?:de sous|de tresorerie|de cash|d argent)(?: (?:j ai|on a|il (?:me |nous )?reste))?(?: (?:de cote|en reserve|d avance|devant (?:moi|nous)))?$/,
        "combien j ai en banque",
      )
      // « Le beurre a augmenté depuis quand ? » : le suivi de son prix.
      .replace(
        /^(?:depuis quand )(?:le |la |les |l )([a-z]{3,}) (?:coute|a augmente|est|a pris)(?: .+)?$|^(?:le |la |les |l )([a-z]{3,}) (?:coute(?:nt)? plus cher|a augmente|ont augmente) depuis quand$/,
        (_, a?: string, b?: string) => `prix du ${a ?? b}`,
      )
      // « Combien j'ai facturé de traiteur ? » : ce que l'on vend, et non les factures reçues.
      .replace(
        /^combien (j ai|on a|nous avons) factures? (?=(?:de |d |en )(?!fournisseurs?|achats?))/,
        "combien $1 vendu ",
      )
      // « On a fait combien à Halloween ? » : une date.
      .replace(/(?<= |^)(?:a|pour|pendant|le soir d|la nuit d) halloween(?= |$)/, "le 31 octobre")
      // « CA de la fête nationale », « ventes d'halloween » : une date, et non le nom d'un produit.
      .replace(
        /(?<=^(?:mon |mes |le |les |quel (?:est|etait) le )?(?:ca|chiffre(?: d affaires)?|ventes?|recettes?|couverts) )(?:de |d |a |pour )?(?:la |l )?(fete nationale|fete du travail|fete de la musique|halloween)(?= |$)/,
        (_, nom: string) =>
          `du ${{ "fete nationale": "14 juillet", "fete du travail": "1er mai", "fete de la musique": "21 juin", halloween: "31 octobre" }[nom]}`,
      )
      // « Prévois-moi le chiffre du 31 » : une prévision, donc le 31 à venir et non le dernier passé.
      .replace(
        /^(?:prevois|prevoyez|anticipe|estime)(?: moi| nous)? (?:le |les |mon |mes |la |ma )?(?:chiffre(?: d affaires)?|ca|ventes|recettes?) (?!d hier|du mois dernier|de la semaine derniere)/,
        "prevision du ca ",
      )
      // « Mon plat qui me coûte le plus cher à faire » : une recette, et non un salaire.
      .replace(
        /^(?:c est quoi |quel est |quels sont )?(?:le |mon |les |mes )?(plats?|recettes?|desserts?|entrees?) (?:qui )?(?:me |nous )?coute(?:nt)? le plus(?: cher)?(?: a (?:faire|produire|preparer))?$/,
        "mon $1 le plus cher a faire",
      )
      // « Quand commence Camille ? » : la date de son contrat.
      .replace(
        /^quand (?:est ce que )?(?:commence|demarre|debute) (?!le |la |les |l |mon |ma |mes |un |une )([a-z]{3,})$/,
        "quand $1 a commence",
      )
      // « Ça sert à quoi le prime cost ? » : ce que le mot veut dire, et non son montant.
      .replace(
        /^(?:(?:et )?(?:ca|il|elle) )?(?:sert|servent) a quoi (?:le |la |les |l |un |une )?(.+)$/,
        "c est quoi $1",
      )
      // « Je suis dans les clous sur le personnel ? » : ce coût face au repère.
      .replace(
        /^(?:est ce que )?(?:je suis|on est|suis je|sommes nous) (?:dans les (?:clous|normes?)|bon|bien|au bon niveau) (?:sur|pour|cote) (?:le |la |les |mon |ma |mes )?(personnel|salaires|masse salariale|equipe|loyer|matieres?|marchandises|food cost|energie)$/,
        "part de $1 dans le ca",
      )
      // « Pourquoi le bénéfice est si bas ? » : où part l'argent, et non la liste des anomalies.
      .replace(
        /^pourquoi (?:le |mon |ma |la |notre |est ce que je fais (?:si |aussi )peu de )?(?:benefices?|resultat|marge|rentabilite) (?:est |sont )?(?:si |aussi |trop |tres )?(?:bas|basse|faible|petite?|mauvaise?|nulle?)$/,
        "comment ameliorer ma rentabilite",
      )
      .replace(
        /^(?:fais |faire |fais moi )?(?:le |un )?(?:point|bilan|resume) (?:sur |de |des )(?:mes |les |nos )?fournisseurs$/,
        "combien ai je achete ce mois ci et chez qui",
      )
      // « Qui remplace Camille si elle est malade ? » : la même recherche que « qui peut remplacer Camille ? ».
      .replace(
        /^qui (?:remplace|remplacerait|remplacera) (?!le |la |les |un |une )([a-z]{3,}) (?:si|quand) .+$/,
        "qui peut remplacer $1",
      )
      // « Je n'arrive pas à me connecter à ma caisse » : la liaison de la caisse, et non le mot de passe.
      .replace(
        /^(?:je n arrive (?:pas|plus) a |impossible de |on n arrive (?:pas|plus) a )(?:me |se )?(?:connecter|relier|brancher) (?:a |avec )?(?:ma |la |notre )caisse$/,
        "ma caisse est bien reliee",
      )
      .replace(
        /^quand (?:a eu lieu|a ete|etait|est arrivee?|date) (?:la |ma )?derniere livraison(?= |$)/,
        "derniere livraison",
      )
      // « Combien de couverts je dois prévoir le 31 ? » : ceux à venir, et non ceux du mois passé.
      .replace(
        /^(?:(?:je|on) (?:dois|doit) prevoir )?combien de (?:couverts|clients) (?:est ce que )?(?:(?:je|on) (?:dois|doit|peux|peut) |dois je |faut il |il faut )?(?:prevoir|attendre) /,
        "combien de couverts prevus ",
      )
      .replace(
        /^(?:je|on) (?:dois|doit) (?:prevoir|attendre) combien de (?:couverts|clients) /,
        "combien de couverts prevus ",
      )
      .replace(
        /^(?:la |une )?(?:prevision|estimation) (?:du nombre )?de (?:couverts|clients) /,
        "combien de couverts prevus ",
      )
      // « Combien de jours de vacances reste-t-il à Marie ? » : ses congés.
      .replace(
        /^(combien (?:de jours )?de|solde de) vacances (?=(?:est ce qu il |il )?(?:me |lui )?(?:reste|restants?)(?= |$))/,
        "$1 conges ",
      )
      // « Combien de repas offerts ? » : ce que la caisse a compté en offerts, et non tous les couverts.
      .replace(
        /^combien (?:de |d )(?:repas|plats?|cafes?|boissons?|desserts?|verres?|articles?|produits?|tables?) offerts?(?= |$)/,
        "remises et offerts",
      )
      // Tour 44 : l'électricité n'est pas un fournisseur, « 200 000 € ce mois-ci » compte ce qui est déjà fait.
      .replace(
        /^(?:est ce que |est ce qu )?(?:je |on )(?:depense|consomme|paie|paye) trop (?:en |d |de |pour (?:le |la |l )?)(electricite|energie|gaz|loyer|assurances?|abonnements?|publicite)(?= |$)/,
        "charges de $1",
      )
      .replace(
        /^(?:(?:quelle|quelles) (?:est |sont )?(?:la |les )?)?differences? entre (?:mes|les|nos) (?:deux |2 |trois )?(?:restaurants?|etablissements?|sites|adresses)$/,
        "quel restaurant vend le plus",
      )
      .replace(
        /^((?:mes |les |nos )?ventes baissent|(?:mon |le )?(?:ca|chiffre) baisse) (?:je fais quoi|que faire|quoi faire|on fait quoi|comment faire|qu est ce que je fais)$/,
        "pourquoi $1",
      )
      .replace(
        /^(?:dans )?combien de (?:temps|jours) (?:il (?:me )?faut )?(?:pour|avant de?|avant d) (?:atteindre|arriver a|faire) (\d[\d ]*)(?: ?(?:€|euros?))? (?=(?:ce|cette) (?:mois|semaine|annee))/,
        "il me manque combien pour faire $1 euros ",
      )
      .replace(
        /^(?:il (?:me |nous )?(?:faut|faudrait)|(?:j ai|on a) besoin de|(?:je|on) (?:dois|doit) (?:mettre|prevoir)) combien de (?:serveu\w+|cuisini\w+|plongeu\w+) (?=(?:lun|mar|mercre|jeu|vendre|same)di|dimanche|demain|ce |cette |la semaine|le |pour )/,
        "il me faut combien de monde ",
      )
      .replace(
        /^(?:ma |la |le |mon )?(?:prochaine? )?(?:commission|visite|inspection) (?:d |de l )?hygiene (?:c est |est |passe )?quand$|^quand (?:a lieu|est|passe) (?:le |la |mon |ma )?(?:prochaine? )?(?:controle|commission|visite|inspection) (?:d |de l )?hygiene$/,
        "controle hygiene quand",
      )
      // Tour 45 : « couteau » n'est pas un coût, « commande … en retard » n'est pas un ordre.
      .replace(
        /^(?:la |ma |mes |les |une )?commandes? (?:de |d |du |chez )?(?:\w+ ){1,3}(?:est |sont |toujours |encore )*en retard$/,
        "quelles commandes sont en retard",
      )
      .replace(
        /^ou en (?:est|sont) (?:ma |la |mes |les )?(?:commandes?|livraisons?)(?: (?:de|du|d|des|chez) .+)?$/,
        "quelles livraisons sont attendues",
      )
      .replace(
        /^(?:est ce que )?(?:le |la |l |mon |ma )?(gaz|electricite|energie|loyer|assurance) (?:a|est|ont) (?:encore |beaucoup )?(?:augmente|monte|baisse)$/,
        "charges de $1",
      )
      .replace(
        /^(?:est ce que |est ce qu )?(?:je suis|on est|nous sommes) (?:plus |trop |moins )?chere?s? (?:que|qu|par rapport a) (?:mes |les |mon |le |la )?(?:voisins?|concurren\w*|autres?(?: restaurants?| restos?)?|quartier)$/,
        "prix de mes concurrents",
      )
      .replace(
        /^qui (?:a |est ce qui a )?(?:fait )?(?:le )?(plus|moins) (?:travaille|bosse)(?= |$)/,
        "qui a fait le $1 d heures",
      )
      .replace(/^qui a (?:travaille|bosse) le (plus|moins)(?= |$)/, "qui a fait le $1 d heures")
      .replace(
        /^combien de (?:jours de )?(?:vacances|conges)(?: payes)? (?:pour|a) (?:un |une )(?:nouveau |nouvelle )?(?:salariee?|serveu\w*|cuisini\w*|employee?|embauchee?)$/,
        "combien de jours de conges par an",
      )
      // « Badger » est le mot de beaucoup de restaurants pour « pointer ».
      .replace(/(?<= |^)badg(e|er|es|ent)(?= |$)(?<!(?:mon|ma|mes|le|la|les|un|son|ses|des|de) badges?)/g, "point$1")
      // « Quel frigo est en retard de relevé ? » : les contrôles à faire, et non les retards de l'équipe.
      .replace(
        /^(?=.*(?<= |^)(?:frigos?|congelateurs?|releves?|temperatures?)(?= |$))(?=.*(?<= )en retard(?= |$))(?!.*(?<= |^)(?:salarie\w*|equipe|serveu\w*|livraison|facture)(?= |$)).*$/,
        "quels controles haccp restent a faire",
      )
      // « Un cuisinier au smic me coûte combien ? »
      .replace(
        /^(?:un |une )(\w+)(?: \w+)? (?:au|paye au|payee au) smic (?:ca )?(?:me |nous |m )?(?:coute\w*|revient a) combien(?: par mois| en tout)?$/,
        "combien coute un $1 au smic",
      )
      .replace(
        /^combien (?:me |ca |ca me )?coute(?:rait|ra)? (?:un |une )(?:cuisinier\w*|commis|plongeu\w*|barman|barmaid|runner|manager)$/,
        "combien coute un serveur par mois",
      )
      // « Le café gourmand marche ? »
      .replace(
        /^((?:est ce que |est ce qu )?(?:le |la |les |l |mon |ma |mes )[a-z]{4,}(?: [a-z]{4,}){0,2} (?:marche|marchent|se vend|se vendent))$/,
        "$1 bien",
      )
      // « On est fermés quand ? », « le café est ouvert le 31 ? » : les fermetures notées.
      .replace(
        /^(?:on est|nous sommes|je suis|sommes nous) fermee?s? quand$|^quand (?:est ce qu )?(?:on est|nous sommes|je suis|sommes nous|est on) fermee?s?$|^(?:mes |les |nos )?(?:prochaines? )?fermetures?(?: prevues?| notees?)?$/,
        "prevision fermeture des 30 prochains jours",
      )
  );
}
