/**
 * Une question ramenée à une tournure connue d'après ses mots, et non d'après une phrase apprise (audit 360°, CA15-38) :
 * « un frigo a dépassé la limite », « des soucis de froid », « quel frigo est trop chaud » parlent tous des relevés.
 */
const mot = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

const FROID = mot("frigos?|refrigerateurs?|congelateurs?|chambres? froides?|chaine du froid|(?:de |du )froid");
/** Un autre sujet qui cite un frigo : la panne, l'achat, le ménage, la règle, un contrôle à faire. */
const PAS_LES_DEGRES = mot(
  "releves?|controles?|nettoy\\w*|lave\\w*|laver|degivr\\w*|combien|degres?|oubli\\w*|manqu\\w*|pannes?|marche(?:nt)? (?:pas|plus)|casse\\w*|repar\\w*|entretien|revision|maintenance|prix|coute\\w*|achet\\w*|garder|conserver|stocker|ranger|legale?|doit|dois|obligatoire|dehors|repas|plats?|que faire|quoi faire|temperatures?|menage|vide\\w*|reste\\w*",
);

/** « Combien de fois un frigo a dépassé la limite » : encore les degrés relevés. */
const HORS_LIMITES = mot("(?:depasse\\w*|hors|au dessus) (?:de )?(?:la |les |des |du |le )?(?:limites?|normes?|seuil)");

const PRODUIT =
  "(?:cafes?|vins?|bieres?|cocktails?|desserts?|entrees?|formules?(?: midi| soir)?|menus?|boissons?|pizzas?|burgers?|plats?(?: du (?:jour|soir|midi))?|tiramisus?|softs?|glaces?|salades?|entrecotes?)";
const MOIS = "janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre";
const QUAND = mot(
  `(?:en |de |d )?(?:${MOIS})(?: 20\\d\\d)?|ce mois(?: ci)?|le mois dernier|cette annee|l annee derniere|l an dernier|en 20\\d\\d|cette semaine|la semaine derniere`,
);
const quand = (texte: string) => (QUAND.exec(texte)?.[0] ?? "").replace(/^(?:de|d) /, "en ");
const avec = (question: string, texte: string) => `${question} ${quand(texte)}`.trim();

/** « Le frigo du bar » : cet appareil ; « quel frigo », « la chaîne du froid » : tous. */
const appareil = (texte: string) => {
  const m =
    /(?<= |^)(?:le|la|mon|ma|du) ((?:frigo|refrigerateur|congelateur|chambre froide)(?: (?:du|de la|de l|des) \w+| \d+)?)(?= |$)/.exec(
      texte,
    );
  return m ? `temperature du ${m[1]}` : "temperatures relevees";
};
const jours = (texte: string) =>
  /(?<= |^)(?:ces|les) derniers jours(?= |$)/.test(texte)
    ? "des 7 derniers jours"
    : (/(?<= |^)(?:hier|avant hier|(?:lun|mar|mercre|jeu|vendre|same)di(?: dernier)?|dimanche(?: dernier)?)(?= |$)/.exec(
        texte,
      )?.[0] ?? "");
const FAIBLE = mot("moins|pire|mal|plus (?:calme|faible)");

export function relireFamille(texte: string): string {
  if (FROID.test(texte) && (!PAS_LES_DEGRES.test(texte) || HORS_LIMITES.test(texte)))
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
      `^(?:quelle part|quel pourcentage|combien|quelle proportion) .*(?:ca|chiffre(?: d affaires)?|ventes) .*?(?:vien(?:t|nent)|provien(?:t|nent)|represente(?:nt)?|est fait(?:e)?) (?:par |avec )?(?:du |des |de la |de l |de |le |la |les |l )?(${PRODUIT})(?= |$)`,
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
