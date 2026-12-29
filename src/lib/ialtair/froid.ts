import {
  EQUIPMENT_KINDS,
  OIL_POLAR_MAX,
  RECEPTION_CATEGORIES,
  THRESHOLD_BASIS_LABELS,
  formatRange,
  formatTemperature,
  isConform,
  productTempCheck,
} from "@/lib/haccp/rules";
import { toDecimal, type D } from "@/lib/finance";
import type { Definition } from "./savoir";

/**
 * « Quelle température pour la chambre froide ? » : le repère du module HACCP pour cet équipement ou ce produit. Une durée de
 * conservation, elle, dépend de la recette et de l'étiquette : IA.LTAIR n'en donne aucune.
 */
const DEMANDE_REPERE =
  /(?<= |^)(?:quelle (?:est la )?temperature (?:\w+ ){0,3}?(?:pour|faut|doit|dois|garder|conserver|stocker|mettre|regler|servir|tenir|je sers|on sert|servir)|temperature (?:max\w*|min\w*|ideale|legale|reglementaire|obligatoire|conseillee)|(?:doit|doivent) (?:etre|rester) a (?:combien|quelle temperature)|(?:quelle temperature|combien) (?:est ce que )?(?:je |on |faut il |dois je |doit on |il faut )?(?:dois |doit |faut )?(?:gard\w*|conserv\w*|stock(?:e|er|es|ent)|rang\w*))(?= |$)/;
/** Un relevé, un jour ou une adresse : la mesure réelle ou la météo, et non le repère. */
const MESURE =
  /(?<= |^)(?:hier|aujourd|ce matin|ce midi|ce soir|demain|semaine|releve\w*|mesure\w*|dehors|meteo|il fait|fait il|fera|actuel\w*|maintenant|en ce moment)(?= |$)/;

/** « Le buffet froid est à 9 », « le bar à salades » : mêmes limites qu'une vitrine réfrigérée (CA15-179). */
const BUFFET_FROID =
  /(?<= |^)(?:buffets? (?:froids?|refrigerees?|de(?:s)? desserts?)|bars? a salades?|buffets? (?:de |a )salades?|salade? bars?)(?= |$)/;
const EQUIPEMENTS: readonly [RegExp, string][] = [
  [/(?<= |^)(?:congelateurs?|congelos?|congels?|armoires? negatives?)(?= |$)/, "congelateur"],
  [
    /(?<= |^)chambres? (?:froides? )?negatives?(?= |$)|(?<= |^)chambres? froides? negatives?(?= |$)/,
    "chambre_negative",
  ],
  [/(?<= |^)chambres? froides?(?= |$)/, "chambre_positive"],
  [
    /(?<= |^)(?:frigos?|frigidaires?|refrigerateurs?|timbres?|armoires? (?:froides?|refrigerees?|positives?))(?= |$)/,
    "refrigerateur",
  ],
  [BUFFET_FROID, "vitrine"],
  // « Vitrine chaude » : elle tient les plats à 63 °C au moins ; « vitrine trop chaude » reste une vitrine froide (C01-528).
  [/(?<= |^)vitrines? (?:chaudes?|chauffantes?)(?= |$)/, "maintien_chaud"],
  [/(?<= |^)vitrines?(?= |$)/, "vitrine"],
  [/(?<= |^)saladettes?(?= |$)/, "saladette"],
  [/(?<= |^)(?:bains? maries?|etuves?|maintien (?:au )?chaud|plats? chauds?)(?= |$)/, "maintien_chaud"],
];
/** « Poisson surgelé », « steaks congelés », « la viande du congélateur » : −18 °C, quel que soit l'aliment (CA15-193). */
const SURGELE =
  /(?<= |^)(?:(?:surgele|congele)e?s?|(?:du|dans le|au|des) congelateurs?|(?:du|dans le|au) congelo)(?= |$)/;
const SURGELE_DIT = /(?<= |^)(?:surgele|congele)e?s?(?= |$)/;
const PRODUITS: readonly [RegExp, string][] = [
  [/(?<= |^)(?:viandes? hachees?|steaks? haches?|tartares?)(?= |$)/, "viande_hachee"],
  [
    /(?<= |^)(?:poissons?|crustaces?|coquillages?|fruits de mer|saumons?|thons?|cabillauds?|bars?|daurades?|soles?|moules|huitres?|crevettes?)(?= |$)/,
    "poisson",
  ],
  [/(?<= |^)(?:volailles?|poulets?|canards?|dindes?|pintades?|lapins?)(?= |$)/, "volaille"],
  [/(?<= |^)abats?(?= |$)/, "abats"],
  [
    /(?<= |^)(?:viandes?|steaks?|boeufs?|veaux?|porcs?|agneaux?|entrecotes?|bavettes?|rotis?|magrets?)(?= |$)/,
    "viande",
  ],
  [/(?<= |^)(?:plats? (?:cuisines?|prepares?)|preparations?)(?= |$)/, "plat_prepare"],
  [/(?<= |^)surgeles?(?= |$)/, "surgele"],
  [
    /(?<= |^)(?:laits?|beurres?|yaourts?|fromages?|cremes? fraiches?|mozzarellas?|produits? laitiers?)(?= |$)/,
    "laitier",
  ],
  [/(?<= |^)glaces?(?= |$)/, "glace"],
];

/** « −18 °C au plus » se lit mieux que « ≤ −18 °C ». */
const plage = (min: string | null, max: string | null) =>
  min === null && max !== null ? `${formatTemperature(max)} au plus` : formatRange(min, max);

const PLAT_TEMOIN: Definition = {
  titre: "Plats témoins",
  texte:
    "En restauration collective (cantine, crèche, maison de retraite), un échantillon de chaque plat se garde au froid au moins 5 jours après le dernier service. Un restaurant ouvert au public n'y est pas obligé, sauf si votre plan de maîtrise sanitaire le prévoit. Source : arrêté du 21 décembre 2009, annexe IV.",
};

/** « Que faire si un frigo est à 8 degrés ? », « le poisson est arrivé à 5 °C, je fais quoi ? » */
const QUE_FAIRE =
  /(?<= |^)(?:que faire|quoi faire|(?:je|on) (?:fais|fait|dois faire) quoi|que dois je faire|qu est ce (?:que je|qu on) fait|c est grave|je (?:refuse|accepte|garde|jette))(?= |$)/;
const DEGRES =
  /(?<= )(?:a |de )?(moins |-|−)?(\d{1,2}(?:,\d)?) ?(?:°c?|degres?|c)(?= |$)|(?<= )(?:a |de )(moins )(\d{1,2}(?:,\d)?)(?= je | on | que | quoi |$)/;
/** « Le poisson est arrivé à 5 degrés » : un fait annoncé, sans « que faire ? » (CA15-57). Une question demande le relevé. */
const CONSTAT =
  /^(?!(?:est ce|quel|quand|combien|ou|qui) )(?:.* )?(?:est|sont|etait|etaient|arrive\w*|livre\w*|livraisons?|recue?s?|reception|affich\w*|indiqu\w*|monte\w*|(?:frigo|refrigerateur|congelateur|congelo|chambre froide|vitrine)(?= a \d))(?= ).* (?:a |de )?(?:moins )?\d/;

/** « Le frigo est à 9 », « il était à 9 hier soir » : le mot « degrés » est sous-entendu. Les groupes sont ceux de `DEGRES`. */
const APPAREIL_A =
  /^(?:le |la |mon |ma |notre )?(?:frigo|refrigerateur|congelateur|congelo|chambre froide|vitrine)(?: [a-z]+){0,3}?(?: \d)?(?: (?:est|etait|affiche|affichait|indique|indiquait|monte|montait))?(?: monte)?(?: a| de)? (moins )?(\d{1,2}(?:,\d)?)(?: (?:hier|ce|cette|depuis|la nuit|aujourd hui|pendant|toute la)(?: \w+){0,3})?$/;

/** « Le frigo du bar est à 9 degrés » : un appareil et sa place, et non le poisson de ce nom. */
const PLACE =
  /(?<= |^)(frigos?|refrigerateurs?|congelateurs?|chambres? froides?|vitrines?) (?:du|de la|de l|des|au|a cote du) bar(?= |$)/g;

/** « Il fait 30 degrés et le frigo est en panne » : la chaleur du jour, et non celle de l'appareil. */
const CHALEUR = /(?<= |^)il (?:fait|faisait|a fait) (?:moins )?\d{1,2}(?:,\d)? ?(?:°c?|degres?|c)(?= |$)(?! dans)/g;

/** « Le stock de beurre est à −3 » : une quantité, et non une température. */
const QUANTITE = /^(?!.*(?:°|degre|temperature)).*(?<= |^)(?:stocks?|inventaire|quantites?)(?= |$)/;

function horsLimite(ecrit: string): Definition | null {
  if (QUANTITE.test(ecrit)) return null;
  const longtemps = LONGTEMPS.test(ecrit);
  // « Depuis ce matin » dit la durée, pas un relevé à lire.
  const texte = ecrit
    .replace(PLACE, "$1")
    .replace(CHALEUR, "")
    .replace(/ (?:depuis|des) (?:hier|ce matin|ce midi)(?: (?:soir|matin|midi))?(?= |$)/, "")
    // « Il était à 9 hier soir » : le degré est donné, le moment ne demande pas le relevé.
    .replace(
      /(?<= )(a (?:moins )?\d{1,2}(?:,\d)?(?: ?(?:°c?|degres?|c))?) (?:hier|ce)(?: (?:soir|matin|midi|nuit))?$/,
      "$1",
    );
  const lu = DEGRES.exec(texte) ?? APPAREIL_A.exec(texte);
  if (!lu || !(QUE_FAIRE.test(texte) || CONSTAT.test(texte)) || MESURE.test(texte)) return null;
  return verdict(texte, `${(lu[1] ?? lu[3]) ? "-" : ""}${(lu[2] ?? lu[4]!).replace(",", ".")}`, longtemps);
}

/** L'équipement et ses limites ; un buffet froid garde son nom. */
function typeNomme(texte: string, code: string) {
  const e = EQUIPMENT_KINDS.find((k) => k.code === code);
  return e && BUFFET_FROID.test(texte) ? { ...e, label: "Buffet froid" } : e;
}

/** La catégorie d'aliment nommée. Le « bar » à salades n'est pas un poisson, et un surgelé garde −18 °C quel que soit l'aliment. */
function categorieNommee(texte: string) {
  const nomme = PRODUITS.find(([mots]) => mots.test(texte.replace(BUFFET_FROID, "")))?.[1];
  const surgele = nomme !== "glace" && SURGELE.test(texte) && (nomme || SURGELE_DIT.test(texte));
  return RECEPTION_CATEGORIES.find((c) => c.code === (surgele ? "surgele" : nomme));
}

/** Le degré dit dans la question, face à la limite du produit ou de l'appareil nommé. */
function verdict(texte: string, degres: string, longtemps = LONGTEMPS.test(texte)): Definition | null {
  const recu = /(?<= |^)(?:livraisons?|livree?s?|arrivee?s?|recue?s?|reception|fournisseur)(?= |$)/.test(texte);
  const p = categorieNommee(texte);
  // « Poisson à -8 » : frais ou surgelé, la limite change tout. Les deux sont dites, jamais une seule.
  const froidDur = RECEPTION_CATEGORIES.find((c) => c.code === "surgele")?.max;
  if (p?.max && froidDur && toDecimal(degres).lt(0) && !isConform(p.max, null, froidDur)) {
    const bon = isConform(degres, null, froidDur);
    return {
      titre: "Température d'un produit",
      texte: `Frais ou surgelé ? Surgelé : ${plage(null, froidDur)}. À ${formatTemperature(degres)}, c'est ${bon ? "dans la limite" : `trop chaud : ${recu ? "refusez-le ou faites noter une réserve sur le bon de livraison" : "ne le recongelez pas et ne le servez pas si vous ne savez pas depuis combien de temps"}`}. Frais : ${plage(null, p.max)}, donc assez froid, mais il est en train de geler : vérifiez le réglage. Notez ${recu ? "la réception avec sa température" : "le relevé"}.`,
      page: {
        href: recu ? "/haccp/receptions" : "/haccp/temperatures",
        label: recu ? "Noter une réception" : "Noter un relevé",
      },
      certitude: "partielle",
    };
  }
  if (p?.max) {
    const bon = isConform(degres, null, p.max);
    return {
      titre: "Température d'un produit",
      texte: `${p.label} : ${plage(null, p.max)}. À ${formatTemperature(degres)}, c'est ${bon ? "dans la limite" : "trop chaud"}. ${
        bon
          ? "Rangez vite au froid et notez le relevé."
          : recu
            ? "Refusez le produit ou faites noter une réserve sur le bon de livraison, puis enregistrez la réception avec sa température."
            : "Ne le servez pas si vous ne savez pas depuis combien de temps. Notez le relevé et ce que vous avez fait."
      }${p.basis === "etiquette" ? " La température écrite sur l'étiquette passe avant." : ""}`,
      page: {
        href: recu ? "/haccp/receptions" : "/haccp/temperatures",
        label: recu ? "Noter une réception" : "Noter un relevé",
      },
    };
  }
  const equipement = EQUIPEMENTS.find(([mots]) => mots.test(texte));
  const e = equipement && typeNomme(texte, equipement[1]);
  if (!e) return null;
  const bon = isConform(degres, e.min, e.max);
  // « Le congélateur est à 18 » : le signe moins est souvent oublié, les deux cas sont dits.
  if (!bon && !degres.startsWith("-") && e.min === null && e.max !== null && isConform(`-${degres}`, null, e.max))
    return {
      titre: "Température d'un appareil",
      texte: `${e.label} : ${plage(null, e.max)}. Si l'écran montre ${formatTemperature(`-${degres}`)}, c'est dans la limite. S'il montre vraiment ${formatTemperature(degres)}, sans le signe moins, c'est hors limite : déplacez les produits dans un autre appareil, jetez ce qui a décongelé et signalez la panne.`,
      page: { href: "/haccp/temperatures", label: "Noter un relevé" },
    };
  // Un appareil qui tient au chaud : on remonte le plat en température, on ne le met pas dans un autre frigo (C01-528).
  if (!bon && equipement[1] === "maintien_chaud")
    return {
      titre: "Température d'un appareil",
      texte: `${e.label} : ${plage(e.min, e.max)}. À ${formatTemperature(degres)}, ce n'est pas assez chaud. ${longtemps ? JETER_LE_TIEDE : `Réchauffez vite les plats à ${formatTemperature(e.min!)} au moins, puis remettez-les quand l'appareil est assez chaud. Jetez-les s'ils sont tièdes depuis plus de deux heures, ou si vous ne savez pas depuis quand.`} Notez ce que vous avez fait, et signalez la panne si la température ne remonte pas.`,
      page: { href: "/haccp/temperatures", label: "Noter un relevé" },
    };
  return {
    titre: "Température d'un appareil",
    texte: `${e.label} : ${plage(e.min, e.max)}. ${
      bon
        ? `À ${formatTemperature(degres)}, c'est dans la limite.`
        : `À ${formatTemperature(degres)}, c'est hors limite. Vérifiez la porte et le réglage, déplacez les produits dans un autre appareil, puis refaites un relevé. ${longtemps ? "Après plusieurs heures au-dessus, jetez les produits fragiles : viande, poisson, plats cuisinés, crème, œufs cassés. Ne les remettez pas au froid pour les servir." : "Jetez les produits fragiles si vous ne savez pas depuis combien de temps."} Notez ce que vous avez fait, et signalez la panne si la température ne revient pas.`
    }`,
    page: { href: "/haccp/temperatures", label: "Noter un relevé" },
  };
}

/** « Depuis ce matin », « depuis 4 heures » : la durée est dite, et elle est longue. */
const JETER_LE_TIEDE = "Après deux heures ou plus sous 63 °C, jetez les plats : les réchauffer ne les rend pas sûrs.";
const LONGTEMPS =
  /(?<= |^)depuis (?:ce matin|hier(?: soir)?|cette nuit|la nuit|(?:plus de )?(?:[2-9]|1\d|2\d|deux|trois|quatre|plusieurs|des) ?h(?:eures?)?)(?= |$)/;
const APPAREIL =
  "(?:frigos?|frigidaires?|refrigerateurs?|congelateurs?|congelos?|congels?|chambres? (?:froides?|negatives?|positives?)|vitrines?|saladettes?|timbres?|buffets? (?:froids?|refrigerees?|de(?:s)? desserts?)|bars? a salades?|buffets? (?:de |a )salades?|salade? bars?|armoires? (?:froides?|refrigerees?|negatives?|positives?))";
const VALEUR = "(moins )?(\\d{1,2}(?:,\\d)?)";
const ENVIRON =
  "(?:(?:qu a|plus de|environ|presque|pres de|sous|en dessous de|au dessous de|au moins|au dessus de|autour de|quasiment|deja|encore|jusqu a|meme) )?";
/** Ce qui peut suivre un degré donné sans son unité ; « 9 h », « 3 portes » ou « 14 euros » n'en sont pas. */
const APRES_LE_DEGRE =
  "(?= ?(?:°c?|degres?|c)(?= |$)|$| (?:hier|avant|apres|aujourd|ce|cette|cet|depuis|pendant|toute?|dans la (?:nuit|matinee|journee|soiree)|la (?:nuit|veille)|en (?:arrivant|ouvrant|rentrant|revenant|pleine|debut|fin|plein)|au (?:matin|reveil|lieu|debut|moment|retour|petit)|quand|et|puis|ou|mais|je|on|que|quoi|ca|il|elle|le (?:matin|soir|midi|week|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)|du (?:matin|soir)|l apres midi|a (?:l|la|mon|notre|midi|minuit|\\d{1,2} h\\w*)|vers|alors|donc|est|tous|toutes|les deux|maintenant|encore|toujours|normal|grave|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|meme|sans)(?= |$))";
const ETAT =
  "(?:est|sont|soit|etait|etaient|ete|(?:re)?mont\\w*|grimp\\w*|pass\\w*|(?:re)?descend\\w*|(?:re)?tomb\\w*|affich\\w*|indiqu\\w*|marqu\\w*|attei\\w*|depass\\w*|(?:re)?trouv\\w*|reste\\w*|bloque\\w*|tourn\\w*|dit|disait|donne|montre|fait|faisait|releve\\w*|mesure\\w*|note\\w*)";
const DEGRE_DIT = [
  // « La chambre froide est montée à 12 cette nuit ».
  `${ETAT} (?:(?:bien|vite|soudain\\w*|brusquement|maintenant|d un coup) )?${ENVIRON}(?:a |de )?${ENVIRON}${VALEUR}${APRES_LE_DEGRE}`,
  // « On a trouvé le frigo à 14 en arrivant ».
  `${APPAREIL}(?: [a-z]+){0,3}?(?: \\d)? a ${ENVIRON}${VALEUR}${APRES_LE_DEGRE}`,
  // « 12 degrés dans la chambre froide », « il faisait 12 dans le frigo ».
  `(?:(?:fait|faisait) ${VALEUR}|${VALEUR} ?(?:°c?|degres?|c)) (?:\\w+ ){0,3}?(?:dans|pour|sur|au) (?:\\w+ )?${APPAREIL}(?= |$)`,
  // « Chambre froide 12 degrés ».
  `${APPAREIL}(?: [a-z]+){0,4}? ${VALEUR} ?(?:°c?|degres?|c)(?= |$)`,
].map((motif) => new RegExp(`(?<= |^)${motif}`, "g"));
const NOMME = new RegExp(`(?<= |^)${APPAREIL}(?= |$)`);
const SEULEMENT_UN_DEGRE = new RegExp(
  `^(?:a |de )?${VALEUR} ?(?:°c?|degres?)(?: (?:hier|ce|cette|la|dans|soir|matin|midi|nuit|journee))*$`,
);
const ARRIVE_A = /(?<= |^)(?:arrivee?s?|livree?s?|recue?s?) a (moins )?(1?\d(?:,\d)?)$/;
/** Un petit numéro (« frigo 2 ») désigne l'appareil. */
const NOMBRE_SEUL = new RegExp(
  `^(?:(?:le|la|mon|ma|notre|releve(?: du| de la)?) )?${APPAREIL} (?:(moins )(?=\\d)|)([5-9]|[1-9]\\d|\\d{1,2},\\d|(?<=moins )\\d)(?: (?:hier|ce|cette|soir|matin|midi|nuit))*$`,
);
/** Une vraie question, une alerte à régler ou un ordre : le degré n'y est pas un fait. */
const PAS_UN_FAIT =
  /^(?:est ce qu(?:e|il|elle)? (?!c est|ca |je |on )|quels? |quelles? |a quelle |qui |ou |note |notes |noter |ajoute\w* |enregistre\w* |saisi\w* )|(?<= |^)(?:combien|quelle temperature|previen\w*|preven\w*|alert\w*|notifi\w*|nettoy\w*|repar\w*|degivr\w*|euros?|prix)(?= |$)|€/;
/** « Il ne descend pas en dessous de 7 », « n'arrive plus à descendre à 4 » : trop chaud, quel que soit le degré visé. */
const NE_DESCEND_PLUS =
  /(?<= |^)(?:(?:re)?descend\w* (?:pas|plus|jamais)|arrive (?:pas|plus) a (?:re)?descendre|refroidi\w* (?:pas|plus|mal))(?= |$)/;
/** « La chambre froide a pris 12 degrés » : une hausse, et non la température atteinte. */
const HAUSSE = new RegExp(
  `(?<= |^)(?:pris|gagne|augmente de|(?:re)?montee?s? de|grimpe de) ${VALEUR}${APRES_LE_DEGRE}`,
);

const SANS_APPAREIL: Definition = {
  titre: "De quel appareil parlez-vous ?",
  texte: `Dites-moi l'appareil ou le produit, par exemple « le frigo était à 9 degrés hier soir ». Les repères : ${[
    "refrigerateur",
    "chambre_positive",
    "congelateur",
  ]
    .map((code) => EQUIPMENT_KINDS.find((k) => k.code === code)!)
    .map((k) => `${k.label.toLowerCase()}, ${plage(k.min, k.max)}`)
    .join(" ; ")}.`,
  page: { href: "/haccp/temperatures", label: "Noter un relevé" },
  certitude: "partielle",
};

/** « Température plat chaud 63 », « température de la blanquette 55 » : le produit et son degré, même sans « à » (CA15-189). */
const PRODUIT_MESURE =
  /^(?:(?:la )?temperature (?:du |de la |de l |des |de |d )?|(?=.* moins \d))([a-z]+(?: [a-z]+){0,3}?) (?:(?:est |etait )?a )?(moins )?(\d{1,2}(?:,\d)?)(?: ?(?:°c?|degres?|c))?$/;
/** Un lieu, un appareil, un liquide de travail, une date ou une vraie question : pas un produit à servir. */
const PAS_UN_PLAT =
  /(?<= |^)(?:bars?|caves?|armoires?|saladettes?|timbres?|meubles?|tiroirs?|cellules?|reserves?|vitrines?|tours?|etuves?|bain marie|huiles?|friteuses?|bains?|fours?|eau|lave|rincage|lavage|salle|cuisine|terrasse|dehors|vins?|bieres?|cafes?|thes?|clim\w*|chauffe\w*|ballon|minimum|minimale|maximum|maximale|ideale?|conservation|cuisson|coeur|hier|demain|matin|midi|soir|semaine|le|ce|cette|depuis|numero|sonde|est|sont|etait|quelle?|combien|et|ou|a|en|pour|trop|relevee?s?)(?= |$)/;
/** « Lait à 7 degrés à la livraison », puis « livraison de lait 7 degrés » : l'aliment, le signe et le degré. */
const LIVRE_A =
  /^(?:le |la |les |l |du |des |de la )?([a-z]+(?: [a-z]+){0,2}?) (?:a )?(moins )?(\d{1,2}(?:,\d)?) ?(?:°c?|degres?|c) (?:a la |en |a )?(?:livraison|reception|l arrivee|livree?s?|a l arrivee)$/;
const ALIMENT_A =
  /^(?:le |la |les |l |mon |ma |mes |des |du )?([a-z]+(?: [a-z]+){0,2}?) (?:est |sont |etait |etaient )?a (moins )?(\d{1,2}(?:,\d)?)( ?(?:°c?|degres?|c))?$/;
const A_LA_LIVRAISON =
  /^(?:livraison|reception|livree?s?|recue?s?) (?:du |de la |de l |des |de |d )?([a-z]+(?: [a-z]+){0,2}?) (?:a )?(moins )?(\d{1,2}(?:,\d)?) ?(?:°c?|degres?|c)$/;
function produitMesure(dit: string): Definition | null {
  const m = PRODUIT_MESURE.exec(dit);
  if (!m || NOMME.test(m[1]!) || PAS_UN_PLAT.test(m[1]!)) return null;
  // « Glace -20 », sans le mot « température » : seulement pour un aliment connu.
  if (!dit.includes("temperature")) return verdict(m[1]!, `-${m[3]!.replace(",", ".")}`);
  const quoi = m[1]!;
  const degres = `${m[2] ? "-" : ""}${m[3]!.replace(",", ".")}`;
  const t = toDecimal(degres);
  const chaud = () => plutotChaud(`${quoi} est a ${m[3]}`) ?? plutotChaud(`plat chaud est a ${m[3]}`) ?? null;
  if (t.gte(40)) return chaud();
  if (PLAT_CHAUD.test(`${quoi} est`) && t.gte(20)) return plutotChaud(`plat chaud est a ${m[3]} degres`) ?? null;
  const connu = verdict(quoi, degres);
  if (connu) return connu;
  // « Température du frigidaire 2 » : un petit numéro peut nommer un appareil.
  if (t.lte(4)) return null;
  return {
    titre: "Température d'un plat",
    texte: `${formatTemperature(degres)} : ni assez froid, ni assez chaud. Un plat froid se garde à 4 °C au plus, un plat chaud à ${HAUT} °C au moins. Entre les deux, les microbes se multiplient vite. S'il refroidit après la cuisson, il doit passer sous 10 °C en moins de deux heures. Sinon, jetez-le si vous ne savez pas depuis combien de temps il est à cette température.`,
    page: { href: "/haccp/temperatures", label: "Noter un relevé" },
    certitude: "partielle",
  };
}

/** Un aliment et son degré, sans verbe. */
function alimentSeul(dit: string): Definition | null {
  // « Surgelés à 4 degrés », « glace à 2 », « poisson décongelé à 5 » : l'aliment et son degré, sans verbe.
  const nu = ALIMENT_A.exec(dit);
  if (nu && !BUFFET_FROID.test(dit) && PRODUITS.some(([mots]) => mots.exec(nu[1]!)?.index === 0)) {
    const degres = `${nu[2] ? "-" : ""}${nu[3]!.replace(",", ".")}`;
    const lu = toDecimal(degres).lt(nu[4] ? 20 : 11) ? verdict(nu[1]!, degres) : null;
    if (lu && (nu[4] || nu[2])) return lu;
    // Sans « degrés », le nombre peut être un prix ou une quantité.
    if (lu)
      return { ...lu, texte: `Si vous parlez de ${formatTemperature(degres)} : ${lu.texte}`, certitude: "partielle" };
  }
  return null;
}

/** L'aliment suivant, au degré dit juste avant ; `undefined` : la phrase dit autre chose. */
function memeDegre(dit: string, avant?: string | null): Definition | null | undefined {
  // « Le poisson livré est à 6 degrés », puis « et la viande ? » : le même degré, avec la limite de cet aliment.
  const autre =
    /^(?:(?:et|ok|oui) )*(?:pour |si c est )?(?:le |la |les |l |du |de la |des )?([a-z]+(?: [a-z]+)?)$/.exec(dit)?.[1];
  const avantCela = autre && avant ? PRODUITS.find(([mots]) => mots.test(avant)) : null;
  if (
    avantCela &&
    /(?<= |^)(?:degres?|°c?|\d+ ?c)(?= |$)/.test(avant!) &&
    PRODUITS.some(([mots]) => mots.test(autre!))
  ) {
    const m = new RegExp(DEGRES.source).exec(avant!);
    const degres = m && (m[2] ? `${m[1] ? "-" : ""}${m[2]}` : `-${m[4]!}`).replace(",", ".");
    const recu = /(?<= |^)(?:livr\w*|recue?s?|arrivee?s?|reception)(?= |$)/.test(avant!) ? " livre" : "";
    if (degres && toDecimal(degres).lt(20)) return verdict(`${autre}${recu}`, degres);
  }
  return undefined;
}

/** « Arrivé à 7 » : des degrés, ou l'heure. */
function arriveA(texte: string): Definition | null {
  // « Le poisson est arrivé à 7 » : 7 degrés ou 7 heures, la réponse le dit.
  const arrive = ARRIVE_A.exec(texte);
  const recu = arrive && !NOMME.test(texte) && verdict(texte, `${arrive[1] ? "-" : ""}${arrive[2]!.replace(",", ".")}`);
  if (recu) {
    const degre = formatTemperature(`${arrive[1] ? "-" : ""}${arrive[2]!.replace(",", ".")}`);
    // Un signe moins ne peut pas être une heure.
    if (arrive[1]) return recu;
    return { ...recu, texte: `Si vous parlez de ${degre} : ${recu.texte}`, certitude: "partielle" };
  }
  return null;
}

/** Un nombre écrit près de l'appareil. */
function nombreSeul(texte: string): Definition | null {
  // « Frigo : 9 » : un nombre seul près de l'appareil. Sans certitude, mais jamais le dernier relevé à la place.
  const seul = NOMBRE_SEUL.exec(texte);
  if (!seul) return null;
  const lu = `${seul[1] ? "-" : ""}${seul[2]!.replace(",", ".")}`;
  const suite = verdict(texte, lu);
  return (
    suite && {
      ...suite,
      texte: `Si vous parlez de ${formatTemperature(lu)} : ${suite.texte}${seul[1] ? "" : ` Pour le relevé d'un appareil qui porte ce numéro, demandez « température du ${NOMME.exec(texte)![0]} ${seul[2]} ».`}`,
      certitude: "partielle",
    }
  );
}

/**
 * « Le frigo était à 9 hier soir », « la chambre froide est montée à 12 » : un degré annoncé pour un appareil froid. Se lit sur les mots
 * de la personne, avant toute récriture : une fois le degré perdu, le dernier relevé noté rassurait à tort (C15-468).
 */
export function degreAnnonce(ecrit: string, avant?: string | null): Definition | null {
  const dit = ecrit
    .replace(PLACE, "$1")
    .replace(CHALEUR, "")
    // « La mousse est restée à 12 sur le buffet » : moins de 20 °C, c'est un buffet froid.
    .replace(
      /^.* a (1?\d(?:,\d)?)(?: ?(?:°c?|degres?|c))? (?:sur|au|dans) (?:le |un |notre |mon )?buffet(?: froid)?$/,
      "buffet froid a $1",
    )
    // « De 3 à 12 », « entre 5 et 9 » : c'est la plus haute qui compte.
    .replace(
      / (?:de (?:moins )?\d{1,2}(?:,\d)?(?: ?(?:°c?|degres?|c))? a|entre (?:moins )?\d{1,2}(?:,\d)? et) (?=(?:moins )?\d{1,2}(?:,\d)?(?! ?h))/g,
      " a ",
    );
  if (PAS_UN_FAIT.test(dit)) return null;
  const mesure = produitMesure(dit);
  if (mesure) return mesure;
  // « Lait à 7 degrés à la livraison », « livraison lait 7 degrés » : la limite à l'arrivée, même sans verbe (CA15-191).
  const livre = LIVRE_A.exec(dit) ?? A_LA_LIVRAISON.exec(dit);
  if (livre) {
    const recu = verdict(`${livre[1]} livre`, `${livre[2] ? "-" : ""}${livre[3]!.replace(",", ".")}`);
    if (recu) return recu;
  }
  const aliment = alimentSeul(dit);
  if (aliment) return aliment;
  const suivi = memeDegre(dit, avant);
  if (suivi !== undefined) return suivi;
  // « Il était à 9 hier soir », « 9 degrés » : l'appareil de la question d'avant.
  const deja = NOMME.test(dit)
    ? null
    : /^(?:(?:et |oui |non )?(?:il|elle|ils|elles|ca|c)|(?:a |de )?(?:moins )?\d)(?= |\d|$|,)/.test(dit) &&
      NOMME.exec(avant ?? "")?.[0];
  const texte = deja ? `${deja} ${dit}` : dit;
  // « 9 degrés hier soir », sans rien avant : l'appareil manque, et ce ne sont pas les ventes du soir.
  if (SEULEMENT_UN_DEGRE.test(texte)) return SANS_APPAREIL;
  const dits = DEGRE_DIT.flatMap((motif) =>
    [...texte.matchAll(motif)].map((m) => {
      const [moins, valeur] = m[2] ? [m[1], m[2]] : [m[3], m[4]!];
      return `${moins ? "-" : ""}${valeur.replace(",", ".")}`;
    }),
  );
  const recu = arriveA(texte);
  if (recu) return recu;
  const appareil = EQUIPEMENTS.find(([mots]) => mots.test(texte));
  const e = appareil && typeNomme(texte, appareil[1]);
  if (!e || !NOMME.test(texte)) {
    // « La viande est montée à 12 degrés cette nuit » : au-delà de 20 °C, on parle d'une cuisson ou d'un plat chaud.
    const froid = dits.length && toDecimal(dits[0]!).lt(20) && !CUISSON.test(texte) && !PLAT_CHAUD.test(texte);
    return froid && /(?<= |^)(?:degres?|nuit|soir|matin|veille)(?= |$)/.test(texte) ? verdict(texte, dits[0]!) : null;
  }
  if (HAUSSE.test(texte) || NE_DESCEND_PLUS.test(texte))
    return {
      titre: "Température d'un appareil",
      texte: `Mesurez la température maintenant. ${e.label} : ${plage(e.min, e.max)}. Au-dessus, vérifiez la porte et le réglage, déplacez les produits dans un autre appareil et signalez la panne. Jetez les produits fragiles si vous ne savez pas depuis combien de temps ils ont réchauffé.`,
      page: { href: "/haccp/temperatures", label: "Noter un relevé" },
    };
  // « Monté à 9 puis redescendu à 3 » : un seul degré hors limite suffit à le dire.
  if (dits.length) return verdict(texte, dits.find((d) => !isConform(d, e.min, e.max)) ?? dits[0]!);
  return nombreSeul(texte);
}

/** Ce qui demande vraiment un relevé, une page ou un autre renseignement. */
const DEMANDE_PRECISE =
  /(?<= |^)(?:combien|quels?|quelles?|quand|comment|temperatures?|releve\w*|degres?|conformes?|limites?|normes?|historique|liste|montre\w*|donne\w*|controle\w*|qui a (?!laisse|oublie)|ou (?:est|sont|trouver)|nettoy\w*|lav(?:e|er|ee|ees)|menage|degivrer|rang\w*|stock\w*|achet\w*|achat|ajout\w*|cree\w*|supprim\w*|prix|cout\w*|factures?|entretien|revision|garantie|devis|inventaire)(?= |$)/;
/** « Chaud », « ne ferme plus », « de l'eau dessous », « a décongelé » : ce que la personne voit. */
const SYMPTOME =
  /(?<= |^)(?:chaude?s?|tiedes?|chauff\w*|decongel\w*|fond|fondent|fondue?s?|mous?|molles?|ramolli\w*|givre\w*|gele\w*|glace partout|degivre\w*|ouverte?s?|(?:pas|mal|plus) (?:bien )?(?:ferme\w*|froid\w*|etanche)|(?:ferme|fait|refroidi\w*|marche|fonctionne|tourne|demarre|s allume)(?:nt)? (?:plus|pas|mal)|bruits?|bips?|bipe\w*|sonne\w*|alarmes?|clignote\w*|coupee?s?|odeurs?|sent|pue\w*|eau|fuites?|fuit|coule\w*|goutte\w*|flaques?|bizarres?|tourne\w*|perime\w*|pourri\w*|hs|mort\w*|lache\w*|eteinte?s?|arrete\w*|debranche\w*|saute|disjonct\w*|problemes?|soucis?|(?:monte|grimpe|augmente)(?:nt)?|trop (?:haute?|elevee?)|anormale?)(?= |$)/;
/** « La température du frigo monte », « trop haute » : décrit un défaut, même avec le mot « température ». */
const TEMPERATURE_ANORMALE =
  /(?<= |^)temperatures? (?:\w+ ){0,4}(?:(?:monte|grimpe|augmente)(?:nt)?|(?:trop|tres) (?:haute?s?|elevee?s?)|anormale?s?|bizarres?)(?= |$)/;
/** « Le frigo va bien ? », « les frigos sont ok » : une question sur l'état, et le dernier relevé y répond. */
const QUESTION_D_ETAT =
  /^(?:est ce qu|y a t il|qu est ce)|(?<= |^)(?:ok|bons?|bonnes?|va bien|vont bien|ca va|tout va|est il|est elle|sont ils|sont elles|a t il|marchent? bien|fonctionnent? bien|il fait froid|a tenu|ont tenu|tient|tiennent|restee?s? froide?s?|bien reglee?s?)(?= |$)/;
/** « Le frigo a-t-il chauffé cette semaine ? », « un frigo trop chaud ce mois-ci » : les relevés de la période répondent. */
const QUESTION_SUR_LES_RELEVES =
  /(?<= |^)ecarts? (?:notes? )?(?:sur |de |du |d )|^est ce qu(?:e|il|elle|un)? (?!c est|ca |c )|(?<= |^)(?:a t|ont|est|sont) (?:il|elle|ils|elles)(?= |$)|(?<= |^)(?:previen\w*|preven\w*|alert\w*)(?= |$)|(?<= |^)(?:a|ont) eu (?:un|des) (?:problemes?|soucis?)(?= |$)|^(?:un|des|les?|mes) frigos? trop chauds? (?:ce mois|cette semaine|hier|en )/;
/** « Le frigo de la cuisine hier », « chambre froide ce matin » : un nom et une date, sans rien décrire. */
const NOM_SEUL = new RegExp(
  `^(?:(?:et|puis|pour|dans|le|la|les|l|mon|ma|mes|nos|notre|du|de|des|celui|celle) )*${APPAREIL}(?: (?:(?:du|de la|de l|des|de|d|au) )?[a-z]+)?(?: \\d{1,2})?(?: (?:hier|aujourd hui|ce|cette|la|le|en|soir|matin|midi|nuit|semaine|mois|derniere?|passee?|week|end|\\d{1,2}|[a-z]+bre|janvier|fevrier|mars|avril|mai|juin|juillet|aout|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))*$`,
);

/** « Les glaces sont toutes molles » : le congélateur, même sans le nommer. Une glace servie en salle fond, c'est normal. */
const GLACE_MOLLE =
  /^(?!.*(?<= |^)(?:clients?|terrasse|tables?|assiettes?|coupes?|recettes?|livr\w*|arrive\w*)(?= |$)).*(?<= |^)(?:glaces?|sorbets?|surgeles?)(?= ).*(?<= )(?:mous?|molles?|fondue?s?|fondent|ramolli\w*|(?:ont|sont|a|est) decongele\w*)(?= |$)/;

/**
 * « La chambre froide est chaude », « les produits du congélateur ont décongelé » : la personne décrit un défaut. Un ancien relevé
 * « dans les limites » la rassurerait à tort (CA15-87). La règle est inversée : un relevé n'est donné que s'il est demandé, toute
 * autre phrase sur un appareil froid demande de mesurer maintenant.
 */
export function appareilDecrit(ecrit: string, avant?: string | null): Definition | null {
  const dit = ecrit.replace(PLACE, "$1").replace(CHALEUR, "");
  const deja = !NOMME.test(dit) && /^(?:et )?(?:il|elle|ils|elles|ca) /.test(dit) ? NOMME.exec(avant ?? "")?.[0] : null;
  const texte = deja || GLACE_MOLLE.test(dit) ? `${deja || "congelateur"} ${dit}` : dit;
  if (!NOMME.test(texte)) return null;
  // « Des produits périmés dans la chambre froide ? » : la question porte sur les dates, pas sur l'appareil.
  if (/(?<= |^)(?:perimee?s?|dates? depassee?s?|dlc)(?= |$)/.test(texte) && !TEMPERATURE_ANORMALE.test(texte))
    return null;
  if (QUESTION_SUR_LES_RELEVES.test(texte)) return null;
  const defaut = TEMPERATURE_ANORMALE.test(texte) || (SYMPTOME.test(texte) && !DEMANDE_PRECISE.test(texte));
  if (!defaut && (DEMANDE_PRECISE.test(texte) || QUESTION_D_ETAT.test(texte) || NOM_SEUL.test(texte))) return null;
  // « Les plats en vitrine se vendent bien » : une vitrine n'est un appareil froid que si un défaut est décrit.
  if (!defaut && /(?<= |^)vitrines?(?= |$)/.test(texte)) return null;
  const appareil = EQUIPEMENTS.find(([mots]) => mots.test(texte));
  const e = appareil && typeNomme(texte, appareil[1]);
  if (!e) return null;
  // « La vitrine chaude ne marche plus » : le risque est l'inverse de celui d'un frigo.
  if (appareil[1] === "maintien_chaud")
    return {
      ...(defaut ? {} : { certitude: "partielle" as const }),
      titre: "Un appareil de maintien au chaud à vérifier",
      texte: `Mesurez la température des plats maintenant : il faut ${HAUT} °C au moins. En dessous, réchauffez-les vite, ou jetez-les s'ils sont tièdes depuis plus de deux heures ou si vous ne savez pas depuis quand. Gardez les autres plats au chaud ailleurs, notez le relevé et signalez la panne.`,
      page: { href: "/haccp/temperatures", label: "Noter un relevé" },
    };
  return {
    ...(defaut ? {} : { certitude: "partielle" as const }),
    titre: "Un appareil froid à vérifier",
    texte: `Mesurez la température maintenant : un ancien relevé ne dit rien de ce que vous voyez. ${e.label} : ${plage(e.min, e.max)}. Au-dessus, fermez la porte, déplacez les produits dans un autre appareil froid et signalez la panne. Jetez les produits fragiles trop chauds, ou si vous ne savez pas depuis combien de temps.${e.min === null ? " Un produit décongelé ne se recongèle pas." : ""} Dans les limites, refaites un relevé dans l'heure et faites contrôler l'appareil si le défaut continue.`,
    page: { href: "/haccp/temperatures", label: "Noter un relevé" },
  };
}

/** « Que faire si la livraison arrive chaude ? » : la règle à l'arrivée, sans degré donné dans la question. */
const LIVRAISON_CHAUDE =
  /(?<= |^)(?:livraisons?|marchandises?|produits?|camion|livreur)(?= ).*(?<= )(?:chaude?s?|tiedes?|pas (?:assez )?froide?s?|decongelee?s?|mauvaise temperature)(?= |$)/;
/** « Le poisson est arrivé tiède », « le livreur a apporté de la viande chaude » : un aliment reçu trop chaud. */
const RECU_CHAUD =
  /^(?!.*(?<= |^)(?:clients?|assiettes?|table|salle|combien)(?= |$))(?=.*(?<= |^)(?:livr\w*|apport\w*|recue?s?|recoit|arrivee?s?|camion)(?= |$)).*(?<= |^)(?:poissons?|viandes?|poulets?|volailles?|steaks?|saumons?|thons?|fruits de mer|coquillages?|huitres?|moules?|homards?|crabes?|crevettes?|surgeles?|oeufs?|glaces?|yaourts?|lait|creme|fromages?|beurre|charcuterie|produits? (?:frais|laitiers?))(?= ).*(?<= )(?:chaude?s?|tiedes?|pas (?:assez )?froide?s?|decongelee?s?|fondue?s?|mous?|molles?|ramollie?s?)(?= |$)/;
const limiteDe = (code: string) => {
  const c = RECEPTION_CATEGORIES.find((x) => x.code === code);
  return c?.max ? formatTemperature(c.max) : "";
};
const RECEPTION_CHAUDE: Definition = {
  titre: "Livraison trop chaude",
  texte: `Mesurez la température à l'arrivée. Au plus : ${limiteDe("viande_hachee")} pour la viande hachée et le poisson, ${limiteDe("viande")} pour la viande et la volaille, ${limiteDe("surgele")} pour le surgelé. Au-dessus, refusez le produit ou écrivez une réserve sur le bon de livraison, puis enregistrez la réception avec sa température.`,
  page: { href: "/haccp/receptions", label: "Noter une réception" },
};

/** « À quelle température je garde le riz chaud ? », « maintien au chaud, c'est combien ? » : un plat, et non un appareil. */
const MAINTIEN =
  /(?<= |^)(?:maintien (?:au )?chaud|(?:garde\w*|garder|tenir|tiens|maintenir|rester?|conserver|servir|sers) (?:\w+ ){0,5}(?:au )?chaude?s?)(?= |$)/;
const CHAUD = EQUIPMENT_KINDS.find((k) => k.code === "maintien_chaud");
const AU_CHAUD: Definition = {
  titre: "Température à respecter",
  texte: `Un plat servi chaud (riz, sauce, viande, soupe) reste à ${formatTemperature(CHAUD?.min ?? "63")} au moins, du début à la fin du service. Votre plan de maîtrise sanitaire passe avant. Source : arrêté du 21 décembre 2009.`,
  page: { href: "/haccp/temperatures", label: "Voir les températures" },
};

/** « À quelle température servir la soupe ? » : un plat chaud. Le vin et les desserts n'ont pas de règle ici. */
const SERVIR =
  /(?<= |^)(?:temperature|degres?)(?= |$).*(?<= )(?:servir|sers|servie?s?|envoyer) (?:(?:la|le|les|une?|des|ma|mon|mes) )?(?:soupes?|sauces?|riz|gratins?|plats? chauds?|ragouts?|bouillons?|puree|legumes chauds?|pates)(?= |$)/;

/** « Combien de temps on peut laisser un plat dehors ? » : aucune durée n'est autorisée par la loi, seulement des degrés. */
const DEHORS =
  /^(?!.*(?<= |^)(?:terrasse|table|client\w*|serveu\w*|cuisinie\w*|salariee?s?|employee?s?|commis|plongeu\w*|chefs?|equipe|livreu\w*|personnes?|gens|quelqu un|vins?|bieres?|champagnes?|sirops?|sodas?|farine|sucre|sel|conserves?|pain|baguettes?|fut|futs)(?= |$)).*(?<= |^)(?:laisser|laisse\w*|rester?|restee?s?|sorti\w*|garder|tenir)(?= ).*(?<= )(?:dehors|hors du (?:frigo|froid)|temperature ambiante|sur le (?:plan|passe|comptoir))(?= |$)/;
const HORS_DU_FROID: Definition = {
  titre: "Un plat hors du froid",
  texte: `La règle donne des températures, pas une durée : un plat chaud reste à ${formatTemperature(CHAUD?.min ?? "63")} au moins, un plat froid reste au froid. Entre les deux, les microbes se multiplient vite : sortez les produits juste avant de les travailler, et jetez en cas de doute. Votre plan de maîtrise sanitaire peut fixer une durée. Source : arrêté du 21 décembre 2009.`,
  page: { href: "/haccp/temperatures", label: "Voir les températures" },
};

/** « Mon huile est à 26 % polaires, je la change ? » : la mesure donnée face à la limite, et non le dernier contrôle noté. */
const POLAIRES =
  /(?<= |^)(?:huiles?|bains?|friture|friteuses?|polaires?)(?= |$).*?(?<= )(\d{1,2}(?:,\d)?) ?(?:%|pour ?cents?)|(?<= |^)(\d{1,2}(?:,\d)?) ?(?:%|pour ?cents?)(?= ).*(?<= )(?:huiles?|polaires?|friture)(?= |$)|(?<= |^)polaires? (?:\w+ ){0,2}(\d{1,2}(?:,\d)?)$/;
function huileMesuree(texte: string): Definition | null {
  const lu = POLAIRES.exec(texte);
  // Un prix ou une quantité d'huile : ce n'est pas une mesure de friture.
  if (!lu || /(?<= |^)(?:prix|coute\w*|augment\w*|hausse|baisse|achet\w*|remise|litres?|marge)(?= |$)/.test(texte))
    return null;
  const dit = (lu[1] ?? lu[2] ?? lu[3])!;
  const trop = toDecimal(dit.replace(",", ".")).gt(OIL_POLAR_MAX);
  return {
    titre: "Huile de friture",
    texte: trop
      ? `Oui, changez-la : ${dit} % de composés polaires, c'est au-dessus de la limite de ${OIL_POLAR_MAX} %. Jetez l'huile dans le bac de collecte, nettoyez la friteuse et notez le changement.`
      : `C'est dans la limite : ${dit} % de composés polaires, pour ${OIL_POLAR_MAX} % au plus. Changez-la tout de même si elle fume, mousse ou sent mauvais, et notez le contrôle.`,
    page: { href: "/haccp/huiles", label: "Noter le contrôle" },
  };
}

/** « Quelle température à cœur pour le poulet ? » : la cuisson, et non la température où il se garde. */
const CUISSON = /(?<= |^)(?:a coeur|cui(?:t|re|s|sent|sson)|cuite?s?)(?= |$)/;
const HACHE = /(?<= |^)(?:hachee?s?|burgers?|boulettes?|tartares?)(?= |$)/;
const ENTIERE =
  /(?<= |^)(?:steaks?|boeuf|entrecotes?|bavettes?|onglets?|faux filets?|cotes?|rumsteck|agneau|gigots?|canards?|magrets?|veau|thons?|saumons?|poissons?|cabillauds?|lieu|bar|dorades?|daurades?|rougets?|truites?|merlans?|merlus|lottes?|turbots?|sardines?|maquereaux?|colins?)(?= |$)/;
/** Une viande ou un poisson nommé : un degré annoncé à son sujet parle de cuisson, jamais du seul service. */
const PROTEINE =
  /(?<= |^)(?:poulets?|poulardes?|chapons?|volailles?|dindes?|dindonneaux?|pintades?|cailles?|coquelets?|cuisses?|nuggets?|tenders?|brochettes?|escalopes?|cotelettes?|jambons?|andouillettes?|boudins?|kebabs?|lapins?|porcs?|cochons?|echine|travers|rotis?|viandes?|saucisses?|merguez|steaks?|boeuf|entrecotes?|bavettes?|onglets?|faux filets?|cotes?|rumsteck|agneau|gigots?|canards?|magrets?|veau|thons?|saumons?|poissons?|cabillauds?|dorades?|daurades?|rougets?|truites?|merlans?|merlus|lottes?|turbots?|sardines?|maquereaux?|colins?)(?= |$)/;
const BLANCHE =
  /(?<= |^)(?:poulets?|poulardes?|chapons?|volailles?|dindes?|dindonneaux?|pintades?|cailles?|coquelets?|lapins?|porcs?|cochons?|echine|travers|saucisses?|merguez|poissons?|saumons?|cabillauds?|thons?)(?= |$)/;
/** Le froid ou l'arrivée : le degré annoncé n'est pas une cuisson. */
const AU_FROID =
  /(?<= |^)(?:livr\w*|arriv\w*|recue?s?|reception|frigos?|refrigerateurs?|chambres?|vitrines?|camion|transport|fournisseur|congel\w*|surgel\w*)(?= |$)/;
const SOURCE_HACHE = {
  label: "Santé.fr, les réflexes en cuisine",
  url: "https://www.sante.fr/eviter-intoxications-alimentaires-gestes-simples/les-reflexes-en-cuisine",
};
/** L'Anses écrit « cuire à cœur (70 °C) » pour les viandes de porc, les volailles et les viandes hachées. */
const SOURCE_70 = {
  label: "Anses, prévenir la salmonellose",
  url: "https://www.anses.fr/fr/content/quest-ce-que-la-salmonellose-et-comment-sen-premunir",
};
const PAGE_PRODUIT = { href: "/haccp/temperatures-produit", label: "Contrôler un plat" };
const HACHE_CUIT: Definition = {
  titre: "Cuire la viande hachée",
  texte:
    "70 °C à cœur est conseillé. Pour les enfants, les femmes enceintes et les personnes fragiles, ne descendez jamais en dessous. Mesurez au milieu du steak, et suivez votre plan de maîtrise sanitaire. Source : Anses.",
  page: PAGE_PRODUIT,
  source: SOURCE_70,
};
/** « Quelle température à cœur pour le poulet ? » : la même valeur que partout ailleurs (CA15-171). */
const CUIRE_BLANCHE: Definition = {
  titre: "Température de cuisson",
  texte:
    "70 °C à cœur pour la volaille, le porc et la viande hachée. Mesurez au milieu du morceau, dans la partie la plus épaisse, avec une sonde propre. Votre plan de maîtrise sanitaire passe avant s'il demande plus. Source : Anses.",
  page: PAGE_PRODUIT,
  source: SOURCE_70,
};
/** Volaille et porc : jamais rosés, contrairement à un magret ou à une côte de bœuf. */
const VOLAILLE_OU_PORC =
  /(?<= |^)(?:poulets?|poulardes?|chapons?|volailles?|dindes?|dindonneaux?|pintades?|cailles?|coquelets?|nuggets?|tenders?|porcs?|cochons?|echine|travers|saucisses?|merguez)(?= |$)/;
const PLAT_CHAUD =
  /(?<= |^)(?:vitrines? (?:chaudes?|chauffantes?)|soupes?|sauces?|riz|gratins?|plats? (?:chauds?|du jour|cuisines?)|plats?(?= (?:est|sont|a) )|ragouts?|bouillons?|puree|pates|lasagnes?|couscous|bain marie|frites?|veloutes?|potages?|legumes?|quiches?|pizzas?|omelettes?|tajines?|blanquettes?|currys?|chilis?|tourtes?|croques?(?: monsieur| madame)?)(?= |$)/;
/** Un plat déjà cuit et tenu au chaud : 63 °C au moins, ce n'est plus une cuisson (CA15-176). */
const TENU_AU_CHAUD =
  /(?<= |^)(?:bain marie|buffet(?! froid)|(?:au|sur le) passe|etuve|vitrines? (?:chaudes?|chauffantes?)|(?:sous la )?lampe|(?:tenue?s?|gardee?s?|maintenue?s?|reste\w*) (?:au )?chaude?s?)(?= |$)/;
const RECHAUFFER = /(?<= |^)(?:rechauff\w*|(?:remise|remettre|remet\w*) en temperature)(?= |$)/;
const HAUT = 63;

/** « 60 degrés », « 60 à cœur », « 58 au centre » : la mesure annoncée, ou null. */
const mesureDite = (texte: string) =>
  /(?<= )(\d{1,3}(?:,\d)?) ?(?:°c?|degres?|c|(?:a|au) coeur|au (?:centre|milieu))(?= |$)/.exec(texte)?.[1] ??
  // « Mon gratin sort du bain-marie à 65, je sers ? » : le mot « degrés » est sous-entendu entre 40 et 99.
  /(?<= )(?:(?:sort\w*|monte\w*|affiche\w*|est|sont) (?:\w+ ){0,3}?(?:a )?|atteint |atteignent )([4-9]\d(?:,\d)?)(?:$| (?:je|on) (?:sers|sors|envoie|peux (?:servir|envoyer|sortir)|arrete)(?= |$)| (?:c est|ca est|est ce que c est) (?:bon|cuit|assez|ok|suffisant)(?= |$)| (?:ca va|ok|bon)(?= |$)| dans (?:le|la|les|l|mon|ma|mes) )/.exec(
    texte,
  )?.[1] ??
  /(?<= )a ([4-9]\d(?:,\d)?) (?:au|sur le|dans le|en|sous la|dans la) (?:bain marie|buffet|passe|etuve|service|lampe|vitrine chaude)(?= |$)/.exec(
    texte,
  )?.[1] ??
  null;

const SAIGNANT = /(?<= |^)(?:saignante?s?|bleue?s?|rosee?s?)(?= |$)/;
const MONTER =
  /(?<= |^)(?:mont\w*|atteindre|atteint|arriver|sortir|sors|sert|servir|sers|servie?s?|envoyer)(?= ).*(?<= )(?:combien|temperatures?|degres?)(?= |$)|(?<= |^)(?:temperatures?|degres?)(?= ).*(?<= )(?:mont\w*|atteindre|sortir|sert|servir|sers|servie?s?)(?= |$)/;

/** « La viande est rouge à cœur », « le poulet est rosé », « pas assez cuit » : un défaut de cuisson, vu à l'œil (CA15-82). */
const PAS_CUIT =
  /(?<= |^)(?:(?:est|sont|encore|reste|restent|trop|tout|toute|un peu) (?:\w+ )?(?:rouges?|roses?|rosee?s?|crue?s?|sanguinolente?s?)|(?:rouges?|roses?|rosee?s?|crue?s?) (?:a coeur|au coeur|a l interieur|dedans|au milieu|au centre|a l os)|(?:pas|mal|peu) (?:assez |bien |tout a fait )?cuite?s?|(?:du |de )sang (?:a l os|a l interieur|dedans)|(?:renvoy\w*|renvoi\w*|rapport\w*|servi) (?:\w+ ){1,5}(?:crue?s?|roses?|rosee?s?))(?= |$)/;
const CUIRE_VOLAILLE: Definition = {
  titre: "Une viande pas assez cuite",
  texte:
    "Ne la servez pas : remettez-la à cuire, puis contrôlez au milieu avec une sonde propre. La volaille et le porc se cuisent à 70 °C à cœur ; pour un poulet, la jointure de la cuisse ne doit être ni rosée ni avec des traces de sang. Si elle a déjà été servie, reprenez l'assiette et changez les couverts. Source : Anses.",
  page: PAGE_PRODUIT,
  source: SOURCE_70,
};
const CUIRE_SELON: Definition = {
  titre: "Une viande encore rouge",
  texte:
    "Tout dépend du produit. Volaille, porc et viande hachée : ne servez pas, remettez à cuire et contrôlez au milieu avec une sonde. Toutes trois se cuisent à 70 °C à cœur (Anses). Une pièce entière de bœuf, d'agneau ou de canard peut se servir rouge si le client l'a demandée ainsi et si votre plan de maîtrise sanitaire le prévoit.",
  page: PAGE_PRODUIT,
  source: SOURCE_70,
};

/** « Le client veut son steak bleu », « le rôti de porc doit monter à combien ? » : la cuisson, sans degré annoncé. */
function cuissonDemandee(texte: string, viande: boolean): Definition | null {
  const hache = HACHE.test(texte) && !BLANCHE.test(texte);
  if (MESURE.test(texte) || !(viande || hache) || AU_FROID.test(texte)) return null;
  // « Le poulet est rosé », « la viande est rouge à cœur, je la sers ? » : la consigne selon le produit.
  if (
    PAS_CUIT.test(texte) &&
    !/(?<= |^)(?:veut|veulent|aime\w*|prefere\w*|combien|vins?|sauces?|cordons?|recettes?|tartares?|carpaccios?|sushis?|sashimis?|fiches?|stocks?|vend\w*|ventes?|prix)(?= |$)/.test(
      texte,
    )
  ) {
    if (VOLAILLE_OU_PORC.test(texte)) return CUIRE_VOLAILLE;
    if (hache || /(?<= |^)(?:viandes?|rotis?|brochettes?|escalopes?|cotelettes?|cuisses?|kebabs?)(?= |$)/.test(texte))
      return CUIRE_SELON;
  }
  const saignant =
    SAIGNANT.test(texte) &&
    !/(?<= |^)(?:cordons?|sauces?|fromages?|vins?|bouteilles?|au bleu|du bleu|vend\w*|ventes?|combien|recettes?|fiches?|stocks?)(?= |$)/.test(
      texte,
    );
  // « Le temps de cuisson d'un poulet » : c'est le cœur du produit qui compte, et non les contrôles du jour.
  const duree =
    /(?<= |^)(?:(?:temps|duree) de cuisson|combien de (?:temps|minutes) (?:\w+ ){0,4}cui(?:re|t|s|sson))(?= |$)/.test(
      texte,
    );
  if (!saignant && !duree && !MONTER.test(texte)) return null;
  if (hache) return HACHE_CUIT;
  if (!duree && VOLAILLE_OU_PORC.test(texte)) return CUIRE_BLANCHE;
  // Une cliente enceinte ne mange pas saignant, même une pièce entière (CA15-247).
  if (saignant && /(?<= |^)enceintes?(?= |$)/.test(texte)) return null;
  if (saignant && ENTIERE.test(texte) && !BLANCHE.test(texte))
    return {
      titre: "Servir une viande bleue ou saignante",
      texte:
        "C'est le choix du client pour une pièce entière (steak, entrecôte, magret), si votre plan de maîtrise sanitaire le prévoit. Saisissez bien toutes les faces. La viande hachée, c'est différent : 70 °C à cœur est conseillé pour les enfants, les femmes enceintes et les personnes fragiles.",
      page: PAGE_PRODUIT,
      source: SOURCE_HACHE,
    };
  return {
    titre: duree ? "Temps de cuisson" : "Température de cuisson",
    texte: `Je ne donne pas ${duree ? "de temps ni " : ""}de température de cuisson pour ce produit : suivez votre plan de maîtrise sanitaire et le guide de bonnes pratiques du restaurateur. Deux repères : une fois cuit, le plat se garde à ${HAUT} °C au moins jusqu'au service, et 70 °C à cœur est conseillé pour la viande hachée des personnes fragiles.`,
    page: PAGE_PRODUIT,
    certitude: "partielle",
  };
}

/** Un degré mesuré dans un plat chaud ou une cuisson ; `undefined` : c'est un plat froid. */
function jugerLeChaud(
  texte: string,
  lu: string,
  t: D,
  { cuire, tenu, longtemps }: { cuire: boolean; tenu: boolean; longtemps: boolean },
): Definition | undefined {
  // À moins de 20 °C, on parle d'un plat froid : les autres règles répondent.
  if (t.lt(20)) return undefined;
  const vu = formatTemperature(lu.replace(",", "."));
  const hache = !tenu && HACHE.test(texte) && !BLANCHE.test(texte);
  // Volaille et porc : 70 °C à cœur, la même valeur que dans les autres réponses (CA15-171).
  if (cuire && VOLAILLE_OU_PORC.test(texte) && !PLAT_CHAUD.test(texte))
    return {
      titre: "Température de cuisson",
      texte: `${vu} : ${
        t.lt(70)
          ? "ce n'est pas assez pour cuire une volaille ou du porc, il faut 70 °C à cœur. Continuez la cuisson, puis mesurez de nouveau au milieu du morceau."
          : `c'est ${t.eq(70) ? "juste les" : "au-dessus des"} 70 °C à cœur conseillés pour une volaille ou du porc, si vous avez mesuré au milieu du morceau.`
      }${t.lt(70) && t.gte(HAUT) ? ` Si le produit est déjà cuit et gardé au chaud, ${HAUT} °C suffisent.` : ""} Votre plan de maîtrise sanitaire passe avant. Source : Anses.`,
      page: PAGE_PRODUIT,
      source: SOURCE_70,
      certitude: "partielle",
    };
  // Une viande entière se sert bleue ou saignante sur demande : 63 °C n'y est pas un minimum de cuisson.
  if (cuire && !hache && t.lt(HAUT) && ENTIERE.test(texte))
    return {
      titre: "Température de cuisson",
      texte: `${vu} : je ne peux pas dire si c'est assez. Une pièce entière se sert parfois rosée ou saignante, à la demande du client : votre plan de maîtrise sanitaire dit laquelle et comment. Pour la tenir au chaud, il faut ${HAUT} °C au moins.`,
      page: PAGE_PRODUIT,
      certitude: "partielle",
    };
  // Les 63 °C valent pour servir chaud un plat déjà cuit : ils ne disent jamais qu'une viande est assez cuite (CA15-63).
  if (cuire && !hache && t.gte(HAUT))
    return {
      titre: "Température de cuisson",
      texte: `${vu} : je ne peux pas dire si c'est assez cuit. ${HAUT} °C est le minimum pour servir chaud un plat déjà cuit, pas une température de cuisson. Pour la cuisson, suivez votre plan de maîtrise sanitaire ; en cas de doute, continuez à cuire, puis mesurez de nouveau au milieu du produit.`,
      page: PAGE_PRODUIT,
      certitude: "partielle",
    };
  const mini = hache ? 70 : HAUT;
  const suite = hache
    ? "Ce repère vaut surtout pour les enfants, les femmes enceintes et les personnes fragiles. Pour les autres clients, suivez votre plan de maîtrise sanitaire. Source : Santé.fr."
    : cuire
      ? "Ce minimum vaut pour servir chaud : pour cuire une volaille ou une viande, votre plan de maîtrise sanitaire peut demander plus."
      : "Votre plan de maîtrise sanitaire passe avant.";
  return {
    titre: "Température d'un plat chaud",
    texte: t.gte(mini)
      ? `${vu} : c'est ${t.eq(mini) ? "juste" : "au-dessus"} ${hache ? `${t.eq(mini) ? "les" : "des"} 70 °C conseillés` : `${t.eq(mini) ? "le" : "du"} minimum de ${mini} °C`}. ${suite}`
      : `${vu} : ce n'est pas assez, ${hache ? "il est conseillé d'atteindre 70 °C à cœur" : `il faut ${mini} °C au moins`}. ${cuire || hache ? "Continuez la cuisson, puis mesurez de nouveau au milieu du produit." : longtemps ? JETER_LE_TIEDE : "Remontez-le vite en température, et jetez-le si vous ne savez pas depuis combien de temps il a refroidi."} ${suite}`,
    page: PAGE_PRODUIT,
    ...(hache ? { source: SOURCE_HACHE } : {}),
  };
}

/** Cuisson, réchauffage et service : une température haute. `undefined` : la question parle d'autre chose. */
function plutotChaud(ecrit: string): Definition | null | undefined {
  // « Magret mesuré à 54 » : la mesure est donnée, et non demandée. « Sort du four » dit où était le plat, pas l'appareil.
  const longtemps = LONGTEMPS.test(ecrit);
  const texte = ecrit
    // « La soupe est à 45 depuis 3 heures » : la durée est lue à part, le degré reste (C01-528).
    .replace(
      /(?<=\d(?: ?(?:°c?|degres?|c))?) depuis (?:ce (?:matin|midi)|hier(?: soir)?|(?:(?:plus|moins|environ|pres) (?:de |d )?)?(?:[a-z0-9]+ )?(?:demi |quart d )?\d* ?(?:h|heures?|min\w*)(?: et (?:demie?|quart))?)$/,
      "",
    )
    .replace(/(?<= |^)(?:mesuree?s?|relevee?s?|controlee?s?) (?=a \d)/, "est ")
    // « Température du plat chaud à 58 » : le degré est donné. Sans lui, le dernier relevé rassurait à tort.
    .replace(
      /^(?:la )?temperature (?:du |de la |de l |des |de |d )(?=.* (?:a |est a )?[4-9]\d(?: ?(?:°c?|degres?|c))?$)/,
      "",
    )
    .replace(/(?<!(?:est|sont|monte\w*|affiche\w*|sort\w*)) a ([4-9]\d)$/, " est a $1")
    .replace(/ (?:qui )?(?:sort|sorti|sortie|sortent|sortis|sorties) du four(?= |$)/, "");
  const rechauffer = RECHAUFFER.test(texte);
  const viande = PROTEINE.test(texte);
  const cuisson =
    CUISSON.test(texte) || /(?<= )\d+(?: ?(?:°c?|degres?|c))? au (?:coeur|centre|milieu)(?= |$)/.test(texte);
  if (/(?<= |^)(?:prix|coute\w*|vendu\w*|four|panne|marge|commande\w*)(?= |$)/.test(texte)) return undefined;
  const lu = mesureDite(texte);
  const t = lu ? toDecimal(lu.replace(",", ".")) : null;
  // « Mon poulet rôti est à 68 degrés, je sers ? » : à plus de 40 °C, ce n'est plus un produit gardé au froid.
  const tenu = !!t?.gte(40) && TENU_AU_CHAUD.test(texte) && !/(?<= |^)(?:cru\w*|cuire|cuisson)(?= |$)/.test(texte);
  const cuire = !rechauffer && !tenu && (cuisson || (viande && !!t?.gte(40) && !AU_FROID.test(texte)));
  if (lu && t && (cuire || rechauffer || tenu || PLAT_CHAUD.test(texte)) && !MESURE.test(texte))
    return jugerLeChaud(texte, lu, t, { cuire, tenu, longtemps });
  if (rechauffer && !MESURE.test(texte))
    return {
      titre: "Réchauffer un plat",
      texte: `Jusqu'à ${HAUT} °C au moins, en moins d'une heure, puis servez-le le jour même. Un plat réchauffé ne se garde pas. C'est la règle de la restauration collective, et un bon repère pour tous. Source : arrêté du 21 décembre 2009, annexe IV.`,
      page: PAGE_PRODUIT,
    };
  const sansChiffre = cuissonDemandee(texte, viande);
  if (sansChiffre) return sansChiffre;
  if (!cuisson) return undefined;
  const demande = /(?<= |^)(?:temperatures?|degres?|combien)(?= |$)/.test(texte);
  // « Combien de poulets cuits ? », « combien coûte… » : un nombre, et non des degrés.
  if (demande && VOLAILLE_OU_PORC.test(texte) && !/combien (?:de |d )(?!degres?)/.test(texte)) return CUIRE_BLANCHE;
  if (HACHE.test(texte) && demande) return HACHE_CUIT;
  return null;
}

const REFROIDI_TROP_LENT: Definition = {
  titre: "Refroidir un plat",
  texte: `Le refroidissement est raté : un plat cuit doit passer de ${HAUT} °C à moins de 10 °C en moins de deux heures. Jetez-le, sauf si votre plan de maîtrise sanitaire prévoit ce cas, et notez ce que vous avez fait. La prochaine fois, partagez-le en petits bacs peu remplis. Source : arrêté du 21 décembre 2009.`,
  page: { href: "/haccp/refroidissement", label: "Noter un refroidissement" },
};

/** « Mon plat est descendu à 10 °C en 3 heures, c'est bon ? » : comparé à la règle du refroidissement. */
function refroidiEn(texte: string): Definition | null {
  // « La sauce n'est pas descendue sous 10 en 2 heures » : le refroidissement est raté (C01-486).
  if (
    /(?<= |^)pas (?:ete )?(?:refroidie?s?|descendue?s?|passee?s?) (?:(?:en dessous|au dessous) de|sous|a) (?:les )?10 ?(?:°c?|degres?|c)? ?(?:en|au bout de|apres) (?:2|deux) ?h/.test(
      texte,
    )
  )
    return REFROIDI_TROP_LENT;
  // « Le prix est descendu à 12 en 2 heures » n'est pas un plat (C01-492).
  if (/(?<= |^)(?:prix|ca|chiffre|notes?|avis|couverts?|ventes?|stocks?|cout|tarifs?|marge)(?= |$)/.test(texte))
    return null;
  if (!/(?<= |^)(?:refroidi\w*|descend\w*|baisse|passe\w*)(?= |$)/.test(texte)) return null;
  const m =
    /(?<= )(?:a )?(\d{1,2}(?:,\d)?)(?: ?(?:°c?|degres?|c)|(?<=descendue?s? a \d{1,2})) (?:en|apres|au bout de) (\d{1,3}(?:,\d)?) ?(h(?:eures?)?|min(?:utes?)?)(?= |$)/.exec(
      texte,
    );
  if (!m) return null;
  const fin = m[1]!.replace(",", ".");
  const minutes = toDecimal(m[2]!.replace(",", "."))
    .times(m[3]!.startsWith("h") ? 60 : 1)
    .toNumber();
  const { conform, problems } = productTempCheck("refroidissement", String(HAUT), fin, minutes);
  return {
    titre: "Refroidir un plat",
    texte: conform
      ? "Oui, c'est dans la règle : moins de 10 °C en moins de deux heures. Gardez-le ensuite entre 0 et 3 °C. Source : arrêté du 21 décembre 2009."
      : `Non : ${problems.join(" et ")}. Un plat cuit doit passer de ${HAUT} °C à moins de 10 °C en moins de deux heures. Jetez-le, sauf si votre plan de maîtrise sanitaire prévoit ce cas, et notez ce que vous avez fait. Source : arrêté du 21 décembre 2009.`,
    page: { href: "/haccp/refroidissement", label: "Noter un refroidissement" },
  };
}

const DECONGELER: Definition = {
  titre: "Décongeler un produit",
  texte:
    "Au froid, entre 0 et 4 °C, jamais sur le plan de travail. Posez-le dans un bac qui recueille le jus, couvert, avec une étiquette et la date. Vous pouvez aussi le cuire encore congelé. Un produit décongelé ne se recongèle pas. Source : arrêté du 21 décembre 2009, annexe VI.",
  page: { href: "/haccp/decongelation", label: "Noter une décongélation" },
};

/** « Coupure de courant pendant 3 heures, le poisson est encore bon ? » : on mesure, aucune durée ne suffit à répondre. */
const SANS_COURANT =
  /(?<= |^)(?:(?:coupures?|pannes?) (?:de |d |du )?(?:courant|electricite|electriques?|secteur)|plus (?:de |d )(?:courant|electricite)|sans (?:courant|electricite)|(?:courant|electricite) (?:(?:a|est|etait|vient d etre|a ete) )?(?:encore |toujours |deja )?(?:saute(?! (?:tout le temps|sans arret|souvent|encore))|coupee?|disjoncte)|(?:a|ont|avez) coupee? (?:l |le |notre |mon )?(?:courant|electricite)|plus (?:de |aucune )?lumiere (?:\w+ ){0,2}(?:tout le (?:restaurant|resto)|partout|nulle part)|disjonct\w*)(?= |$)/;
const COURANT_COUPE: Definition = {
  titre: "Coupure de courant et produits froids",
  texte: `La durée ne suffit pas pour répondre : mesurez les produits. Au plus : ${limiteDe("viande_hachee")} pour la viande hachée et le poisson, ${limiteDe("plat_prepare")} pour les plats préparés, ${limiteDe("viande")} pour la viande et la volaille. Plus chaud, sans savoir depuis quand : jetez. Un produit décongelé ne se recongèle pas. Pendant la coupure, gardez les portes fermées. Notez l'heure, les températures et ce que vous jetez : votre assurance peut le demander.`,
  page: { href: "/haccp/temperatures", label: "Noter un relevé" },
};

/** « Le disjoncteur saute » : trouver l'appareil en cause, avant de parler des produits froids (C06-232). */
const DISJONCTE =
  /(?<= |^)(?:(?:disjoncteurs?|compteurs?(?: electriques?)?|tableaux?(?: electriques?)?|plombs?|fusibles?|courant(?= saute (?:tout le temps|sans arret|souvent|encore))) (?:\w+ ){0,3}(?:saut\w*|tomb\w*|declench\w*|grille\w*|remont\w*|disjonct\w*|part|partent)|(?:fait|font) (?:tout )?(?:sauter|disjoncter)|(?:ca|tout) (?:a )?disjonct\w*)(?= |$)/;
const DISJONCTEUR: Definition = {
  titre: "Le disjoncteur saute",
  texte:
    "Débranchez ou éteignez les appareils, baissez toutes les manettes du tableau, remettez la principale, puis les autres une par une. Celle qui refait sauter le courant est en cause : laissez-la baissée et ne forcez pas. Une odeur de brûlé, de l'eau ou des étincelles : n'y touchez pas, appelez un électricien, et le 18 s'il y a de la fumée. Si les frigos ont été coupés, gardez leurs portes fermées et mesurez les produits avant de les servir. Signalez ensuite la panne.",
  page: { href: "/administratif/pannes", label: "Signaler la panne" },
};
const PARLE_DU_FROID =
  /(?<= |^)(?:frigos?|congel\w*|chambres? froides?|produits?|viandes?|poissons?|jeter|bons?|heures?|temperatures?)(?= |$)/;

export function temperatureConseillee(texte: string): Definition | null {
  if (DISJONCTE.test(texte) && !PARLE_DU_FROID.test(texte)) return DISJONCTEUR;
  if (
    SANS_COURANT.test(texte) &&
    !/(?<= |^)(?:combien coute|coutent?|factures?|prix|liste|historique|ou (?:est|se trouve))(?= |$)/.test(texte)
  )
    return COURANT_COUPE;
  const huile = huileMesuree(texte);
  if (huile) return huile;
  const refroidi = refroidiEn(texte);
  if (refroidi) return refroidi;
  if (
    /(?<= |^)decongel(?:e|er|ation|ent|ons)(?= |$)/.test(texte) &&
    !/(?<= |^)(?:combien de (?:produits?|kilos?)|quels?|liste|registre|imprim\w*|etiquettes?|note\w*|hier|aujourd)(?= |$)/.test(
      texte,
    )
  )
    return DECONGELER;
  const chaud = plutotChaud(texte);
  if (chaud !== undefined) return chaud;
  if (RECU_CHAUD.test(texte) && !DEGRES.test(texte)) return RECEPTION_CHAUDE;
  if (LIVRAISON_CHAUDE.test(texte) && /(?<= |^)(?:que|quoi|comment|si)(?= )/.test(texte) && !DEGRES.test(texte))
    return RECEPTION_CHAUDE;
  const alerte = horsLimite(texte);
  if (alerte) return alerte;
  if (/(?<= |^)(?:plats?|echantillons?|repas) temoins?(?= |$)/.test(texte)) return PLAT_TEMOIN;
  if (DEHORS.test(texte)) return HORS_DU_FROID;
  if (SERVIR.test(texte) && !MESURE.test(texte)) return AU_CHAUD;
  if (
    MAINTIEN.test(texte) &&
    !MESURE.test(texte) &&
    /(?<= |^)(?:combien|quelle?|temperatures?|degres?)(?= |$)/.test(texte) &&
    !/combien de temps/.test(texte)
  )
    return AU_CHAUD;
  // « Température surgelés », « température du poisson surgelé » : la limite de l'aliment, et non des relevés d'appareils.
  const aliment = /^(?:la )?temperatures? (?:de la |de l |du |des |de |d )?([a-z]+(?: [a-z]+){0,2})$/.exec(texte)?.[1];
  const limite = Boolean(aliment && !NOMME.test(aliment) && PRODUITS.some(([mots]) => mots.exec(aliment)?.index === 0));
  if ((!limite && !DEMANDE_REPERE.test(texte)) || MESURE.test(texte)) return null;
  const p = categorieNommee(texte);
  if (p?.max && p.basis)
    return {
      titre: "Température à respecter",
      texte: `${p.label} : ${plage(null, p.max)}. Source : ${THRESHOLD_BASIS_LABELS[p.basis]}. L'étiquette du fabricant et votre plan de maîtrise sanitaire passent avant.`,
      page: { href: "/haccp/temperatures", label: "Voir les températures" },
    };
  const equipement = EQUIPEMENTS.find(([mots]) => mots.test(texte));
  const e = equipement && typeNomme(texte, equipement[1]);
  if (!e) return null;
  // « Chambre froide » sans autre mot : les deux existent.
  const autre =
    e.code === "chambre_positive" && !/positive/.test(texte)
      ? EQUIPMENT_KINDS.find((k) => k.code === "chambre_negative")
      : undefined;
  return {
    titre: "Température à respecter",
    texte: `${e.label} : ${plage(e.min, e.max)}.${autre ? ` ${autre.label} : ${plage(autre.min, autre.max)}.` : ""} C'est le réglage de départ d'ALTAIR : votre plan de maîtrise sanitaire passe avant.${e.max && e.code !== "congelateur" ? " Viande hachée et poisson frais : 2 °C au plus." : ""}`,
    page: { href: "/haccp/temperatures", label: "Voir les températures" },
  };
}
