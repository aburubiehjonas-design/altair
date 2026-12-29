import { type Period, isFixedCategory, Money, VARIABLE_CATEGORIES, toDecimal, formatEUR, type D } from "@/lib/finance";
import { type PeriodeLue, lirePeriode, nbJours } from "@/lib/ialtair/periode";
import { AU_MOIS, memeAuMois, AU_PRORATA } from "@/lib/ialtair/au-mois";
import { normaliser } from "@/lib/ialtair/texte";
import { article, evolution, minuscule, valeur } from "@/lib/ialtair/reponse";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import {
  type Demande,
  aVenir,
  miseEnGarde,
  moisEntierDe,
  periodeDe,
  type Reponseur,
  absent,
  TROP_BEAU,
  pct1,
  avecDates,
  blocChiffres,
  LIGNES_MAX,
  lienPeriode,
} from "@/lib/services/steering/ialtair-commun";
import { pasEncoreConnu, resultats } from "@/lib/services/steering/ialtair-resultat";
import {
  comparable,
  partDesCharges,
  refusDeComparer,
  PAR_RAPPORT_A_L_AN,
  douteux,
  manque,
} from "@/lib/services/steering/ialtair-finance-commun";
import { posteRetire, chargeDite } from "@/lib/services/steering/ialtair-postes";

/** « Combien je paie de loyer ? » sans période : le dernier mois entier, et non un loyer coupé au jour d'hier (C19-182). */
function moisDesCharges(d: Demande): PeriodeLue {
  const p = moisEntierDe(d, "charges");
  if (!p.parDefaut || !p.enCours || p.nature !== "mois" || !AU_MOIS.test(d.texte)) return p;
  const entier = lirePeriode("le mois dernier", d.today);
  return entier ? { ...entier, parDefaut: true } : p;
}

/**
 * Charges fixes connues avant et absentes maintenant, établissement par établissement (C19-194) : une facture de loyer pas encore
 * reçue pour un restaurant n'est pas un loyer qui baisse.
 */
async function pasEncoreRecues(d: Demande, p: Period, avant: Period) {
  const parSite = await Promise.all(
    d.sites.map(async (s) => {
      const [m, a] = await Promise.all([p, avant].map((q) => getOperatingResult(d.ctx, [s.id], q)));
      const la = new Set(m!.chargesByCategory.map((x) => x.category));
      return a!.chargesByCategory
        .filter(
          (x) => isFixedCategory(x.category) && !la.has(x.category) && Money.of(x.amountHt).compare(Money.zero()) > 0,
        )
        .map((x) => ({ category: x.category, dit: d.sites.length > 1 ? `${x.label} (${s.name})` : x.label }));
    }),
  );
  return parSite.flat();
}
const PAS_RECUES = (dits: readonly string[]) =>
  `Pas encore ${dits.length > 1 ? "connues" : "connue"} sur cette période, alors ${dits.length > 1 ? "qu'elles l'étaient" : "qu'elle l'était"} avant : ${dits.join(", ")}. Le total est donc incomplet.`;

const PLUS_VITE =
  /(?<= |^)(?:charges?|depenses?|frais|couts?) (?:\w+ ){0,3}plus vite que (?:\w+ ){0,2}(?:ventes?|chiffre|ca|recettes?)(?= |$)|(?<= |^)(?:ventes?|chiffre(?: d affaires)?|ca|recettes?) (?:\w+ ){0,3}plus vite que (?:\w+ ){0,2}(?:charges?|depenses?|frais|couts?)(?= |$)/;

/** Quand les deux reculent, « avancer plus vite » ne veut rien dire : celle qui baisse le plus est nommée. */
function vitesse(charges: D, ventes: D): string {
  if (charges.eq(ventes)) return "Vos charges et vos ventes bougent au même rythme";
  const enBaisse = charges.isNegative() && ventes.isNegative();
  const devant = enBaisse ? charges.lt(ventes) : charges.gt(ventes);
  const [a, b] = devant ? ["charges", "ventes"] : ["ventes", "charges"];
  return `Vos ${a} ${enBaisse ? "baissent" : "avancent"} plus vite que vos ${b}`;
}

/** Les charges et les ventes face à la période d'avant, et celle des deux qui avance le plus vite. */
function chargesContreVentes(
  d: Demande,
  p: PeriodeLue,
  o: Pick<Awaited<ReturnType<typeof resultats>>, "r" | "avant" | "c"> & { pasRecues: string[]; comparables: boolean },
) {
  const { r, avant, c } = o;
  const avantDit = article(avecDates(minuscule(c.avantDit), c.avant));
  const pct = (a: string | null, b: string | null) =>
    a === null || b === null || !Money.of(b).amount.gt(0)
      ? null
      : Money.of(a).amount.div(Money.of(b).amount).minus(1).times(100);
  const ch = pct(r.chargesHt.value, avant.chargesHt.value),
    ve = pct(r.revenueHt.value, avant.revenueHt.value);
  const signe = (x: NonNullable<typeof ch>) => `${x.gt(0) ? "+" : ""}${pct1(x).replace(/^-/, "−")}`;
  const ligne = (nom: string, a: string | null, b: string | null, x: typeof ch) => [
    nom,
    a === null ? "Donnée manquante" : formatEUR(Money.of(a)),
    b === null ? "Donnée manquante" : formatEUR(Money.of(b)),
    x ? signe(x) : "—",
  ];
  const sur = o.comparables && ch && ve;
  return blocChiffres("charges", d, p, {
    titre: "Charges face aux ventes",
    texte: sur
      ? `${vitesse(ch, ve)} : charges ${signe(ch)}, ventes ${signe(ve)} par rapport ${avantDit}.`
      : `Je ne peux pas comparer les deux de façon fiable : ${o.pasRecues.length ? "des charges ne sont pas encore connues" : "des achats, des salaires ou des ventes manquent"} sur une des deux périodes.${ve ? ` Vos ventes : ${signe(ve)} par rapport ${avantDit}.` : ""}`,
    chiffres: [],
    sources: r.chargesHt.sources,
    certitude: "partielle",
    tableau: {
      colonnes: ["HT", "Période", "Avant", "Évolution"],
      nombres: [1, 2, 3],
      lignes: [
        ligne("Ventes", r.revenueHt.value, avant.revenueHt.value, ve),
        ligne("Charges connues", r.chargesHt.value, avant.chargesHt.value, sur ? ch : null),
      ],
    },
    aSavoir: [...o.pasRecues, ...manque(r)],
    liens: [lienPeriode(d, "/finance/charges", "Voir les charges", p)],
  });
}

/** Charges de la période et d'avant, une fois la question lue : fixes, variables, sans un poste. */
async function lireCharges(d: Demande) {
  // « Combien me coûte un couvert ? » : les charges s'arrêtent au même jour que les couverts reçus (C19-459).
  const mois = moisDesCharges(d),
    servie = periodeDe(d, "resultat");
  const jusquAuxVentes =
    /(?<= |^)couverts?(?= |$)/.test(d.texte) &&
    servie.period.from === mois.period.from &&
    servie.period.to < mois.period.to;
  const p = jusquAuxVentes ? servie : mois;
  const { r, avant, c, k } = await resultats(d, p);
  const avantPar = new Map(avant.chargesByCategory.map((x) => [x.category, x.amountHt]));
  // « Mes charges fixes » : loyer, énergie, assurances… sans les achats ni les salaires, comme la page Charges fixes.
  const fixes = /(?<= |^)(?:charges?|couts?|frais) fixes?(?= |$)/.test(d.texte);
  // « Mes charges variables » (C19-160) : celles qui suivent les ventes, comme dans le seuil de rentabilité.
  const variables = !fixes && /(?<= |^)(?:charges?|couts?|frais) variables?(?= |$)/.test(d.texte);
  // « Mes charges hors salaires », « hors loyer » : la même liste, sans ce poste.
  const retire = variables ? null : posteRetire(d.texte);
  const rows = r.chargesByCategory
    .filter((x) => !retire?.libelle.test(normaliser(x.label)))
    .filter((x) => (fixes ? isFixedCategory(x.category) : !variables || VARIABLE_CATEGORIES.includes(x.category)))
    .sort((a, b) => toDecimal(b.amountHt).comparedTo(toDecimal(a.amountHt)));
  const total =
    fixes || variables || retire
      ? Money.sum(rows.map((x) => Money.of(x.amountHt)))
      : r.chargesHt.value === null
        ? null
        : Money.of(r.chargesHt.value);
  return { d, p, r, avant, c, k, avantPar, fixes, variables, retire, rows, total };
}
type Lues = Awaited<ReturnType<typeof lireCharges>>;

/** Écart du total avec la période demandée, ou la raison de ne pas le donner. */
function ecartDuTotal({ d, r, avant, c }: Lues) {
  // « Charges de novembre par rapport à octobre » : la comparaison demandée est dans la phrase principale.
  // Une charge connue d'un seul côté fausserait l'écart ; la même absente des deux côtés, non.
  const memes = r.missingCategories.join() === avant.missingCategories.join();
  const ecart =
    d.contre && memes && comparable(r, avant) ? evolution(r.chargesHt, avant.chargesHt, minuscule(c.avantDit)) : null;
  // « Charges d'octobre contre décembre », dont les achats manquent encore : la réponse le dit (C19-427).
  const refus =
    d.contre && !ecart && r.chargesHt.value !== null
      ? refusDeComparer(
          d.contre.dit,
          avant.chargesHt.value === null
            ? "aucune charge n'y est connue"
            : comparable(r, avant)
              ? "les mêmes charges ne sont pas connues des deux côtés"
              : "des achats manquent",
        )
      : "";
  return { ecart, refus };
}

async function ecartDesFixes({ d, p, r, avant, c, fixes, retire, rows, total }: Lues) {
  // « Charges fixes d'octobre par rapport à novembre » : leur écart, si les mêmes postes sont connus des deux côtés (C19-458).
  const fixesAvant = fixes && !retire ? avant.chargesByCategory.filter((x) => isFixedCategory(x.category)) : [];
  const postes = (xs: readonly { category: string }[]) =>
    xs
      .map((x) => x.category)
      .sort()
      .join();
  // Une charge connue avant et pas encore reçue pour un restaurant n'est pas une baisse.
  const enAttente = d.contre && fixes && !retire && (await pasEncoreRecues(d, p.period, c.avant)).length > 0;
  const evolutionFixes =
    d.contre && fixes && !retire && total && !enAttente && postes(rows) === postes(fixesAvant)
      ? evolution(
          { ...r.chargesHt, value: total.toFixed() },
          { ...avant.chargesHt, value: Money.sum(fixesAvant.map((x) => Money.of(x.amountHt))).toFixed() },
          minuscule(c.avantDit),
        )
      : null;
  return evolutionFixes
    ? ` C'est ${evolutionFixes}.`
    : d.contre && fixes && !retire && rows.length
      ? ` ${refusDeComparer(d.contre.dit, "les mêmes charges fixes ne sont pas connues des deux côtés").trim()}`
      : "";
}

function fixesParJour({ d, p, total }: Lues) {
  // « Mes charges fixes par jour » : réparties sur les jours du calendrier.
  return total && nbJours(p.period) > 1 && /(?<= |^)(?:par jour|chaque jour|journalieres?)(?= |$)/.test(d.texte)
    ? `Environ ${formatEUR(total.div(nbJours(p.period)).round())} HT par jour, en comptant tous les jours du calendrier. `
    : "";
}

/** Poste nommé dans la question, avec son montant d'avant. */
function posteDemande({ d, avantPar, retire, rows }: Lues) {
  const dite = retire ? null : chargeDite(d.texte);
  const ligne = dite && rows.find((x) => dite[1].test(normaliser(x.label)));
  const surLigne =
    !!dite &&
    /(?<= |^)(?:par|chaque|un) couverts?(?= |$)/.test(d.texte) &&
    !/(?<= |^)(?:personnel|salaires?)(?= |$)/.test(d.texte);
  // « Combien je paie de loyer ? » : cette charge-là d'abord, ou le dire si elle n'est pas connue.
  const anDernier = !d.contre && PAR_RAPPORT_A_L_AN.test(d.texte);
  const avantLigne = ligne && avantPar.get(ligne.category);
  return { dite, ligne, surLigne, anDernier, avantLigne };
}
type Poste = ReturnType<typeof posteDemande>;

function coutDuCouvert({ d, r, fixes, variables, retire, total }: Lues, surLigne: boolean) {
  // « Combien me coûte un couvert ? » : toutes les charges, ou le seul poste nommé, réparties sur les couverts servis.
  const servis = r.covers.value === null ? null : toDecimal(r.covers.value);
  const poste = /(?<= |^)(?:personnel|equipe|salaires?|masse salariale)(?= |$)/.test(d.texte)
    ? { f: r.payrollChargesHt, dit: "de personnel" }
    : /(?<= |^)(?:nourriture|marchandises?|matieres?|achats?|food cost)(?= |$)/.test(d.texte)
      ? { f: r.costOfGoods, dit: "de marchandises, boissons comprises" }
      : null;
  const reparti = poste && !retire ? (absent(poste.f) ? null : Money.of(poste.f.value!)) : total;
  return !surLigne && reparti && servis?.gt(0) && /couverts?/.test(d.texte)
    ? `${fixes || (poste && poste.f !== r.costOfGoods && !retire) ? "" : miseEnGarde(r)}Un couvert vous coûte environ ${formatEUR(reparti.div(servis).round())} HT${poste && !retire ? ` ${poste.dit}` : fixes ? " de charges fixes" : variables ? " de charges variables" : retire ? `, hors ${retire.dit}` : ", toutes charges comprises"}, pour ${valeur(r.covers)} couverts. `
    : "";
}

/** Commissions demandées sans dire lesquelles : cartes et plateformes, réunies puis séparées. */
function phraseCommissions({ d, fixes, variables, retire, rows }: Lues) {
  // « Combien de commissions ? » sans dire lesquelles : celles des cartes et celles des plateformes, réunies puis séparées (C19-346).
  const commissions =
    !retire && !fixes && !variables && /(?<= |^)commissions(?= |$)/.test(d.texte)
      ? rows.filter((x) => x.category === "bank_fees" || x.category === "platform_commissions")
      : null;
  if (!commissions) return "";
  if (!commissions.length) return "Aucune commission n'est connue sur cette période. ";
  return `Commissions et frais bancaires : ${formatEUR(Money.sum(commissions.map((x) => Money.of(x.amountHt))))} HT${commissions.length > 1 ? ` (${commissions.map((x) => `${minuscule(x.label)} : ${formatEUR(Money.of(x.amountHt))}`).join(" ; ")})` : ""}. ${commissions.some((x) => x.category === "platform_commissions") ? "" : "Aucune commission de plateforme n'est connue. "}`;
}

function phraseDuPoste(lues: Lues, { dite, ligne, surLigne, anDernier, avantLigne }: Poste) {
  const { d, p, r, c } = lues;
  if (!dite) return phraseCommissions(lues);
  if (!ligne) return `Aucune charge « ${dite[2]} » n'est connue sur cette période. `;
  const servis = r.covers.value === null ? null : toDecimal(r.covers.value);
  // « Mon loyer par jour » : ce poste réparti sur les jours du calendrier, avant son montant (C15-466).
  const ligneParJour =
    ligne && nbJours(p.period) > 1 && /(?<= |^)(?:par jour|chaque jour|journalieres?)(?= |$)/.test(d.texte)
      ? `Environ ${formatEUR(Money.of(ligne.amountHt).div(nbJours(p.period)).round())} HT par jour, en comptant tous les jours du calendrier. `
      : "";
  // « Combien d'électricité par couvert ? » : ce poste, et non toutes les charges (C19-356).
  const ligneParCouvert =
    surLigne && ligne && servis?.gt(0)
      ? `Environ ${formatEUR(Money.of(ligne.amountHt).div(servis).round())} HT par couvert, pour ${valeur(r.covers)} couverts. `
      : "";
  const avantDit = d.contre ? `pour ${minuscule(c.avantDit)}` : anDernier ? "un an avant" : "la période d'avant";
  return `${ligneParJour}${ligneParCouvert}${ligne.label} : ${formatEUR(Money.of(ligne.amountHt))} HT${avantLigne ? `, contre ${formatEUR(Money.of(avantLigne))} ${avantDit}` : ""}. `;
}

function evolutionDuPoste({ d, r, avant, c }: Lues, { ligne, anDernier, avantLigne }: Poste) {
  // « Elle a augmenté ? » : ce poste face à la période de comparaison, et non toutes les charges.
  return ligne && avantLigne
    ? evolution(
        { ...r.chargesHt, value: ligne.amountHt },
        { ...avant.chargesHt, value: avantLigne },
        d.contre ? minuscule(c.avantDit) : anDernier ? "un an avant" : "la période d'avant",
      )
    : null;
}

/** Poids du poste dans les ventes ou dans les charges, avec le repère du métier pour un loyer. */
function partDuPoste({ d, r }: Lues, { dite, ligne }: Poste) {
  // « Mon loyer représente combien du CA » : la part, avec les ventes HT de la même période.
  const ventesHt = ligne && r.revenueHt.value !== null ? Money.of(r.revenueHt.value) : null;
  // « Part de l'énergie dans mes charges » : rapportée aux charges, et non aux ventes (C19-431).
  const parmi = ligne ? partDesCharges(d.texte, r, ligne.amountHt) : null;
  const part = parmi
    ? `${parmi} `
    : ventesHt &&
        ventesHt.amount.gt(0) &&
        /(?<= |^)(?:represente\w*|part|pourcent\w*|poids|pese\w*|ca|trop|chere?|normale?|elevee?|correcte?|raisonnable)(?= |$)/.test(
          d.texte,
        )
      ? `C'est ${pct1(Money.of(ligne!.amountHt).amount.div(ventesHt.amount).times(100))} du CA HT. `
      : "";
  // « Mon loyer est trop cher ? » : le repère du métier à côté de sa part. Les autres charges n'en ont pas de sourcé.
  const repere =
    part && !parmi && dite![2] === "loyer"
      ? ["Repère pour un loyer de restaurant : souvent entre 6 % et 10 % du CA HT (L'Hôtellerie Restauration)."]
      : [];
  // « C'est trop ? » : le verdict d'abord, face au même repère.
  const partLoyer = repere.length ? Money.of(ligne!.amountHt).amount.div(ventesHt!.amount).times(100) : null;
  const verdict =
    partLoyer && /(?<= |^)(?:trop|chere?|normale?|elevee?|correcte?|raisonnable)(?= |$)/.test(d.texte)
      ? partLoyer.gt(10)
        ? "Il pèse plus que le repère courant, de 6 % à 10 % du CA HT. "
        : "Il ne dépasse pas le repère courant, de 6 % à 10 % du CA HT. "
      : "";
  return { part, repere, verdict };
}

function partDuTotal({ d, r }: Lues, { ligne }: Poste) {
  // « Quel est mon taux de charges ? » : toutes les charges face aux ventes HT de la même période (C19-341).
  return !ligne &&
    r.revenueHt.value !== null &&
    r.chargesHt.value !== null &&
    Money.of(r.revenueHt.value).amount.gt(0) &&
    /(?<= |^)(?:taux|pourcent\w*|%)(?= |$)/.test(d.texte)
    ? `, soit ${pct1(Money.of(r.chargesHt.value).amount.div(Money.of(r.revenueHt.value).amount).times(100))} du CA HT`
    : "";
}

/** Hausses ou baisses demandées, et les charges connues avant mais pas encore reçues. */
async function lireMouvements(lues: Lues, poste: Poste) {
  const { d, p, r, avant, c, fixes, variables } = lues;
  const { dite, ligne, avantLigne } = poste;
  // « Quelle charge a le plus augmenté ? » : l'écart en euros avec la période d'avant.
  const hausse =
    /(?<= |^)(?:plus (?:augmente|monte|grimpe)|(?:quelles? )?(?:charges?|depenses?|frais) (?:\w+ ){0,3}(?:augment|monte|grimpe|hausse|derape)\w*)(?= |$)/.test(
      d.texte,
    ) && !dite;
  // « Quelle charge a baissé ? » : la même liste, dans l'autre sens.
  const recul =
    !dite && /(?<= |^)(?:charges?|depenses?|frais) (?:\w+ ){0,3}(?:baisse|diminue|recule)\w*(?= |$)/.test(d.texte);
  const enMoins =
    !!ligne &&
    !!avantLigne &&
    isFixedCategory(ligne.category) &&
    Money.of(ligne.amountHt).compare(Money.of(avantLigne)) < 0;
  const attendues =
    hausse || recul || enMoins || PLUS_VITE.test(d.texte)
      ? (await pasEncoreRecues(d, p.period, c.avant)).filter((x) => !enMoins || x.category === ligne!.category)
      : [];
  const pasRecues = attendues.length ? [PAS_RECUES(attendues.map((x) => x.dit))] : [];
  // « Mes charges ont-elles augmenté ? » : l'évolution du total d'abord, sauf si des achats manquent d'un côté (C19-178).
  const leTotal = (hausse || recul) && !fixes && !variables && !/(?<= |^)(?:quel(?:le)?s?|plus)(?= |$)/.test(d.texte);
  const change =
    leTotal && comparable(r, avant) && !attendues.length
      ? evolution(r.chargesHt, avant.chargesHt, avecDates(minuscule(c.avantDit), c.avant))
      : null;
  const sens = !leTotal
    ? ""
    : change
      ? `Charges : ${change}. `
      : `Je ne peux pas dire si le total a bougé : ${comparable(r, avant) ? "des charges ne sont pas encore connues" : "des achats manquent"} sur une des deux périodes. `;
  return { hausse, recul, attendues, pasRecues, sens };
}
type Mouvements = Awaited<ReturnType<typeof lireMouvements>>;

function postesQuiBougent({ p, c, avantPar, rows }: Lues, { recul, attendues }: Mouvements) {
  // Mois entamé : une charge au mois ne compte que pour les jours passés.
  const coupe = p.enCours && p.nature === "mois";
  return rows
    .map((x) => ({ x, de: avantPar.get(x.category) }))
    .filter((y): y is { x: (typeof rows)[number]; de: string } => !!y.de)
    .map(({ x, de }) => ({
      x,
      de,
      ecart: recul ? Money.of(de).sub(Money.of(x.amountHt)) : Money.of(x.amountHt).sub(Money.of(de)),
    }))
    .filter((y) => y.ecart.compare(Money.zero()) > 0)
    .filter((y) => !recul || !attendues.some((m) => m.category === y.x.category))
    .filter(
      (y) =>
        !coupe ||
        !isFixedCategory(y.x.category) ||
        !memeAuMois(Money.of(y.x.amountHt), p.period, Money.of(y.de), c.avant),
    )
    .sort((a, b) => b.ecart.compare(a.ecart));
}

function blocMouvements(lues: Lues, m: Mouvements, anDernier: boolean) {
  const { d, p, r } = lues;
  const { recul, attendues, pasRecues, sens } = m;
  const montees = postesQuiBougent(lues, m);
  return blocChiffres("charges", d, p, {
    titre: recul ? "Charges qui baissent" : "Charges qui augmentent",
    texte: montees.length
      ? `${sens}${recul && douteux(r) ? `${TROP_BEAU} ` : ""}${montees[0]!.x.label} : ${formatEUR(montees[0]!.ecart)} HT de ${recul ? "moins" : "plus"} ${anDernier ? "qu'un an avant" : "que la période d'avant"} (${formatEUR(Money.of(montees[0]!.x.amountHt))} contre ${formatEUR(Money.of(montees[0]!.de))}).`
      : `${sens}Aucune charge n'a ${recul ? "baissé" : "augmenté"} par rapport à ${anDernier ? "un an avant" : "la période d'avant"}.`,
    chiffres: [],
    sources: r.chargesHt.sources,
    certitude: douteux(r) || attendues.length ? "partielle" : "sure",
    ...(montees.length
      ? {
          tableau: {
            colonnes: ["Charge", "Montant HT", "Avant", recul ? "En moins" : "En plus"],
            nombres: [1, 2, 3],
            lignes: montees
              .slice(0, LIGNES_MAX)
              .map((y) => [
                y.x.label,
                formatEUR(Money.of(y.x.amountHt)),
                formatEUR(Money.of(y.de)),
                formatEUR(y.ecart),
              ]),
          },
        }
      : {}),
    aSavoir: [...pasRecues, ...manque(r)],
    liens: [lienPeriode(d, "/finance/charges", "Voir les charges", p)],
  });
}

/** Aucune charge sur la période : ce qui est connu du dernier mois, au lieu d'une réponse vide. */
function chargesDuDernierMois({ d, p, fixes, variables, retire }: Lues, dite: Poste["dite"]) {
  return pasEncoreConnu(d, p, "vos charges", (m) => {
    const la = m.chargesByCategory.filter((x) => (dite ? dite[1].test(normaliser(x.label)) : true));
    const vues = dite
      ? la
      : fixes
        ? la.filter((x) => isFixedCategory(x.category))
        : variables
          ? la.filter((x) => VARIABLE_CATEGORIES.includes(x.category))
          : la;
    if (retire || !vues.length) return null;
    const de = dite ? minuscule(vues[0]!.label) : `charges${fixes ? " fixes" : variables ? " variables" : ""}`;
    return `${formatEUR(Money.sum(vues.map((x) => Money.of(x.amountHt))))} HT ${/^[aeiouyéèêh]/.test(de) ? "d'" : "de "}${de}`;
  });
}

type PhraseDuPoste = {
  seule: string;
  /** « C'est trop ? » : le loyer face au repère du métier. */
  verdict: string;
  part: string;
  plusTard: boolean;
  petites: boolean;
  premiere: Lues["rows"][number] | undefined;
  partTotale: string;
};

/** Phrase principale de la liste des charges. */
async function phraseDesCharges(
  lues: Lues,
  { seule, part, verdict, plusTard, petites, premiere, partTotale }: PhraseDuPoste,
  surLigne: boolean,
) {
  const { r, fixes, variables, retire, total } = lues;
  const extreme = premiere
    ? `La plus ${petites ? "petite" : "grosse"} : ${minuscule(premiere.label)}, ${formatEUR(Money.of(premiere.amountHt))}.`
    : "";
  const debut = plusTard
    ? "Cette période n'a pas commencé : voici seulement ce qui est déjà noté, d'autres charges viendront. "
    : "";
  const fixesPar = fixesParJour(lues);
  const parCouvert = coutDuCouvert(lues, surLigne);
  if (fixes || variables || retire) {
    const quoi = [fixes ? "fixes" : variables ? "variables" : "", retire ? `hors ${retire.dit}` : ""];
    return `${debut}${fixesPar}${parCouvert}${formatEUR(total!)} HT de charges ${quoi.filter(Boolean).join(" ")}.${await ecartDesFixes(lues)} ${extreme}`;
  }
  const { ecart, refus } = ecartDuTotal(lues);
  const precis = seule || parCouvert;
  return `${debut}${seule ? "" : `${refus}${fixesPar}`}${parCouvert}${verdict}${seule}${part}${precis ? "Toutes charges : " : ""}${valeur(r.chargesHt)}${precis ? "" : ` de charges${partTotale}`}.${ecart && !seule ? ` C'est ${ecart}.` : ""} ${extreme}`;
}

function titreDesCharges({ fixes, variables, retire }: Lues) {
  if (retire) return { titre: `Charges${fixes ? " fixes" : ""} hors ${retire.dit}` };
  if (fixes) return { titre: "Charges fixes" };
  return variables ? { titre: "Charges variables" } : {};
}

function tableauDesCharges({ avantPar, total }: Lues, rangees: Lues["rows"]) {
  return {
    colonnes: ["Charge", "Montant HT", "Part", "Avant"],
    nombres: [1, 2, 3],
    lignes: rangees.slice(0, LIGNES_MAX).map((x) => {
      const a = avantPar.get(x.category);
      return [
        x.label,
        formatEUR(Money.of(x.amountHt)),
        total && !total.isZero() ? pct1(Money.of(x.amountHt).amount.div(total.amount).times(100)) : "—",
        a ? formatEUR(Money.of(a)) : "—",
      ];
    }),
  };
}

export const charges: Reponseur = async (d) => {
  const lues = await lireCharges(d);
  const { p, r, avant, c, k, fixes, variables, retire, rows } = lues;
  const poste = posteDemande(lues);
  const { dite, ligne } = poste;
  const m = await lireMouvements(lues, poste);
  const { attendues, pasRecues } = m;
  // Mois entamé : une charge au mois ne compte que pour les jours passés.
  const coupe = p.enCours && p.nature === "mois";
  // « Mes charges augmentent plus vite que mes ventes ? » : les deux évolutions, côte à côte (C19-357).
  const course = PLUS_VITE.test(d.texte) && !dite && !retire && !fixes && !variables;
  if (course && rows.length)
    return chargesContreVentes(d, p, {
      r,
      avant,
      c,
      pasRecues,
      comparables: comparable(r, avant) && !attendues.length,
    });
  if ((m.hausse || m.recul) && rows.length) return blocMouvements(lues, m, poste.anDernier);
  // « Quelles charges fixes l'année prochaine ? » : ce qui est déjà noté n'est pas tout ce qu'il y aura à payer (CA15-149).
  const plusTard = aVenir(d, p);
  // « Mes plus petites charges » : la liste dans l'autre sens, et la plus petite nommée (C19-402).
  const petites =
    !dite &&
    /(?<= |^)(?:plus (?:petite|faible|basse)s?|moins (?:grosse|elevee|importante|chere)s?)(?= |$)/.test(d.texte);
  const rangees = petites ? rows.filter((x) => Money.of(x.amountHt).amount.gt(0)).reverse() : rows;
  const { part, repere, verdict } = partDuPoste(lues, poste);
  const bouge = evolutionDuPoste(lues, poste);
  const reduites = fixes || variables || !!retire;
  const partielle = (douteux(r) && !fixes) || (dite && !ligne) || attendues.length > 0 || plusTard;
  return blocChiffres("charges", d, p, {
    ...titreDesCharges(lues),
    texte: rows.length
      ? await phraseDesCharges(
          lues,
          {
            seule: phraseDuPoste(lues, poste),
            part,
            verdict,
            plusTard: !!plusTard,
            petites,
            premiere: rangees[0],
            partTotale: partDuTotal(lues, poste),
          },
          poste.surLigne,
        )
      : ((await chargesDuDernierMois(lues, dite)) ?? "Aucune charge n'est connue sur cette période."),
    ...(bouge ? { points: [`${ligne!.label} ${bouge}.`] } : {}),
    chiffres: rows.length && !reduites ? [k("chargesHt", true)] : [],
    ...(reduites ? { sources: r.chargesHt.sources } : {}),
    certitude: !rows.length ? "absente" : partielle ? "partielle" : "sure",
    ...(rows.length ? { tableau: tableauDesCharges(lues, rangees) } : {}),
    aSavoir: fixes
      ? [...(coupe ? [AU_PRORATA] : []), "Les salaires et les achats ne sont pas comptés ici."]
      : [
          ...repere,
          ...pasRecues,
          ...(coupe && ligne && isFixedCategory(ligne.category) ? [AU_PRORATA] : []),
          ...(variables
            ? ["Marchandises, commissions de carte et de plateformes, redevances : les salaires n'y sont pas."]
            : []),
          ...manque(r),
        ],
    liens: [
      fixes
        ? lienPeriode(d, "/finance/charges-fixes", "Voir les charges fixes", p)
        : lienPeriode(d, "/finance/charges", "Voir les charges", p),
    ],
  });
};
