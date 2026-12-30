/**
 * « Mes ventes baissent depuis quand ? » (audit 360°, CA15-46) : la personne affirme un sens, la réponse le confirme ou le
 * corrige avant les chiffres. Le sens vient de la comparaison déjà calculée dans la réponse, jamais d'un nouveau calcul.
 */
import type { Bloc } from "./reponse";

const BOUGE =
  "(?:baiss\\w*|chut\\w*|recul\\w*|diminu\\w*|mont(?:e|ent)|augment\\w*|progress\\w*|grimp\\w*|(?:s )?amelior\\w*|bouge|bougent|evolue|evoluent|stables?)";
const dit = (nom: string) =>
  new RegExp(
    `(?<= |^)(?:${nom})(?: \\w+){0,3}? ${BOUGE}(?= |$)|(?<= |^)${BOUGE} (?:mon |mes |le |les |ma |la )?(?:${nom})(?= |$)|^depuis quand (?:mon |mes |le |les |ma |la )?(?:${nom})(?= |$)`,
  );

/** Ce que la question dit bouger, le point de la réponse qui le mesure, et la question qui montre chaque mois. */
const MESURES: readonly { sujet: Bloc["sujet"]; mots: RegExp; point: string; nom: string; mois: string }[] = [
  {
    sujet: "couverts",
    mots: dit("ticket(?: moyen)?|panier(?: moyen)?"),
    point: "Ticket moyen",
    nom: "Votre ticket moyen",
    mois: "Ticket moyen mois par mois",
  },
  {
    sujet: "couverts",
    mots: dit("couverts|clients|frequentation"),
    point: "Couverts",
    nom: "Vos couverts",
    mois: "Couverts mois par mois",
  },
  {
    sujet: "ca",
    mots: new RegExp(
      `${dit("ventes|chiffre(?: d affaires)?|ca|recettes|cela|activite").source}|^(?:et )?(?:la |le |il |elle |mon |ma )?(?:\\w+ )?${BOUGE}(?: depuis quand| ou (?:pas|non))?$|(?<= |^)(?:on|ca|cela) (?:a )?(?:moins bien|mieux) (?:marche|travaille|vendu)(?= |$)|(?<= |^)(?:on|ca|cela) (?:marche|travaille) (?:moins bien|mieux)(?= |$)|(?<= |^)(?:je|on) vends? (?:moins|plus) (?:de |d )`,
    ),
    point: "CA HT",
    nom: "Vos ventes",
    mois: "Ventes par mois",
  },
  {
    sujet: "personnel",
    mots: dit("masse salariale|salaires|(?:cout du )?personnel"),
    point: "Coût du personnel",
    nom: "Votre coût du personnel",
    mois: "Masse salariale mois par mois",
  },
  {
    sujet: "achats",
    mots: new RegExp(
      `${dit("achats|depenses").source}|(?<= |^)(?:depense|depensons|achete|achetons) (?:plus|moins)(?= |$)`,
    ),
    point: "Achats",
    nom: "Ces achats",
    mois: "Achats mois par mois",
  },
  {
    sujet: "resultat",
    mots: dit("resultat|benefices?|rentabilite"),
    point: "Résultat",
    nom: "Votre résultat",
    mois: "Résultat mois par mois",
  },
];
/** Une période comparée, une cause ou une hypothèse : la réponse est déjà précise. */
const AUTRE = /(?<= |^)(?:si|combien|par rapport|entre|que|quel\w*|comment|prix)(?= |$)/;
const ECART = /^(.+?) ([+−-]?)(\d+,\d) % (par rapport .+?)\.$/;

/** « C'est mieux que d'habitude ? », après un chiffre d'affaires, des couverts ou un coût du personnel. */
const HABITUDE =
  /(?<= |^)(?:mieux|plus|moins(?: bien)?|pire|moins bon)(?: \w+)? (?:que|qu) (?:d habitude|normal(?:ement)?|la normale)(?= |$)/;
const SELON_SUJET: Partial<Record<Bloc["sujet"], string>> = {
  ca: "CA HT",
  couverts: "Couverts",
  personnel: "Coût du personnel",
};

/** « Ma facture d'électricité », puis « elle a augmenté ? » : ce poste-là, avec son nom, et non toutes les charges. */
const POSTE_BOUGE = new RegExp(`(?<= |^)${BOUGE}(?= |$)`);
const ECART_DU_POSTE = /^(.+?) (?:([+−-])(\d+,\d) %|(stable)) (par rapport .+?)\.$/;
function posteQuiBouge(posee: string, bloc: Bloc): string | null {
  if (bloc.sujet !== "charges" || AUTRE.test(posee) || !POSTE_BOUGE.test(posee)) return null;
  const m = (bloc.points ?? [])
    .map((p) => ECART_DU_POSTE.exec(p))
    .find((x) => x && bloc.texte.includes(`${x[1]} :`) && !x[1]!.startsWith("Charges d'exploitation"));
  if (!m) return null;
  const [, nom, signe, taux, stable, face] = m;
  return stable
    ? `${nom} : stable ${face}.`
    : `${nom} : ${signe === "+" ? "en hausse" : "en baisse"}, ${signe}${taux} % ${face}.`;
}

export function direTendance(question: string, blocs: Bloc[]): Bloc[] {
  const posee = question.replace(/^est ce qu(?:e)? /, "");
  const [premier, ...reste] = blocs;
  const poste = premier && posteQuiBouge(posee, premier);
  if (poste)
    return [{ ...premier, texte: `${poste} ${premier.texte.replace(/^Jugez avec ces repères\. /, "")}` }, ...reste];
  const habitude = HABITUDE.test(posee);
  if (!premier || premier.certitude === "absente" || (!habitude && AUTRE.test(posee))) return blocs;
  const mesure = MESURES.find((x) =>
    habitude ? x.point === SELON_SUJET[premier.sujet] : x.sujet === premier.sujet && x.mots.test(posee),
  );
  const ecart =
    mesure &&
    (premier.points ?? [])
      .map((p) => ECART.exec(p))
      .find((m) => m?.[1] === mesure.point || (mesure.sujet === "ca" && m?.[1] === "Ventes"));
  if (!mesure || !ecart) return blocs;
  // Un produit ou une famille : la réponse mesure ses ventes, et non le CA.
  const nom = ecart[1] === "Ventes" ? "Ces ventes" : mesure.nom;
  const verbe = nom.startsWith("Votre ") ? "est" : "sont";
  const sens =
    ecart[3] === "0,0" ? (verbe === "est" ? "stable" : "stables") : ecart[2] === "+" ? "en hausse" : "en baisse";
  const depuis = /(?<= |^)depuis quand(?= |$)/.test(posee)
    ? ` Pour voir depuis quand, demandez « ${mesure.mois} ».`
    : "";
  return [
    {
      ...premier,
      texte: `${nom} ${verbe} ${sens} : ${ecart[2]}${ecart[3]} % ${ecart[4]}. ${premier.texte.replace(/^Jugez avec ces repères\. /, "")}${depuis}`,
    },
    ...reste,
  ];
}
