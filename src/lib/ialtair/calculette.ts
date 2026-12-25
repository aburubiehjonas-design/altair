/**
 * Les calculs du quotidien dont tous les nombres sont dans la question : « 80 plats à 15 € », « 7 h 30 fois 5 jours »,
 * « prix au kilo si 250 g coûtent 4 € ». Aucune donnée lue, aucun flottant : `Money` et `D`.
 */
import { D, Money, formatEUR, toDecimal } from "@/lib/finance";
import type { Calcul } from "./savoir";

const N = "(\\d{1,9}(?:,\\d{1,4})?)";
const E = "(?: ?(?:€|euros?))";
const lire = (s: string) => toDecimal(s.replace(",", "."), "nombre");
const dit = (d: D, decimales = 2) =>
  d
    .toDecimalPlaces(decimales, D.ROUND_HALF_UP)
    .toString()
    .replace(".", ",")
    .replace(/\B(?<!,\d*)(?=(\d{3})+(?!\d))/g, " ");
const pluriel = (d: D, mot: string) => `${dit(d)} ${mot}${d.abs().gte(2) ? "s" : ""}`;
/** 37,5 → « 37 h 30 ». */
const heures = (d: D) => {
  const minutes = d.times(60).toDecimalPlaces(0, D.ROUND_HALF_UP);
  const reste = minutes.mod(60);
  return `${dit(minutes.minus(reste).div(60))} h${reste.isZero() ? "" : ` ${reste.toString().padStart(2, "0")}`}`;
};
const eur = (d: D) => formatEUR(Money.of(d.toFixed(4)).round());
/** Chaque suite de mots ne se lit que d'une façon : deux lectures possibles, répétées, bloquaient le calcul sans fin. */
const FIN = "(?: (?:(?:ca |cela )?(?:fait|donne|represente|coute|font)|combien|quoi|en tout|au total))*$";
const DEBUT =
  "^(?:et |si |combien (?:font |fait |coutent |coute )?|j ai vendu |je vends |on vend |on a vendu |calcule )*";

type Regle = readonly [RegExp, (m: RegExpExecArray) => Calcul | null];
const REGLES: readonly Regle[] = [
  // « 3 personnes à 12 € de l'heure pendant 5 heures »
  [
    new RegExp(
      `${DEBUT}${N} (?:personnes?|salariee?s?|serveurs?|serveuses?|cuisiniers?|extras?|employee?s?)(?: payee?s?)? a ${N}${E}(?: brut| net)?(?: (?:de l |par |l )?h(?:eure)?)?(?: brut| net)? (?:pendant|sur|pour|fois|x) ${N} ?h(?:eures?)?${FIN}`,
    ),
    (m) => {
      const [n, taux, h] = [lire(m[1]!), lire(m[2]!), lire(m[3]!)];
      return {
        titre: "Coût de ces heures",
        texte: `${eur(n.times(taux).times(h))} pour ${heures(n.times(h))} de travail, avant cotisations patronales.`,
        detail: [`${dit(n)} × ${eur(taux)} × ${heures(h)}`],
      };
    },
  ],
  // « 80 plats à 15 € ça fait combien »
  [
    new RegExp(
      `${DEBUT}${N} (?!(?:h|heures?|%|€|euros?|personnes?|kg|kilos?|g|grammes?|jours?|mois|ans?) )([a-z]{3,}) a ${N}${E}(?: (ht|ttc))?${FIN}`,
    ),
    (m) => ({
      titre: "Total",
      texte: `${dit(lire(m[1]!))} ${m[2]} à ${eur(lire(m[3]!))} font ${eur(lire(m[1]!).times(lire(m[3]!)))}${m[4] ? ` ${m[4].toUpperCase()}` : ""}.`,
      detail: [],
    }),
  ],
  // « 7 h 30 fois 5 jours »
  [
    new RegExp(
      `${DEBUT}(\\d{1,3}) ?h ?(\\d{2})? (?:fois|x|par jour (?:pendant|sur)|pendant|sur) ${N}(?: jours?| semaines?| shifts?| services?)?${FIN}`,
    ),
    (m) => {
      const h = lire(m[1]!).plus(lire(m[2] ?? "0").div(60));
      return {
        titre: "Total d'heures",
        texte: `${heures(h)} × ${dit(lire(m[3]!))} = ${heures(h.times(lire(m[3]!)))}.`,
        detail: [],
      };
    },
  ],
  // « Combien d'heures dans un mois à 39 heures »
  [
    new RegExp(
      `^combien d heures (?:par mois |dans (?:un|le) mois |au mois |mensuelles )(?:a |pour |avec |en )?(?:un contrat (?:de )?)?${N} ?h(?:eures?)?(?: (?:par|la) semaine)?$|^${N} ?h(?:eures?)? (?:par|la) semaine (?:ca |cela )?(?:fait|font|donne) combien (?:d heures )?(?:par|dans le|dans un) mois$`,
    ),
    (m) => {
      const h = lire((m[1] ?? m[2])!);
      if (h.gt(60)) return null;
      return {
        titre: "Heures du mois",
        texte: `${dit(h)} heures par semaine font ${dit(h.times(52).div(12))} heures par mois en moyenne, pauses non payées à part.`,
        detail: [`${dit(h)} × 52 semaines ÷ 12 mois`],
      };
    },
  ],
  // « 500 € par jour, ça fait combien par mois »
  [
    new RegExp(
      `${DEBUT}${N}${E}(?: ht| ttc)?(?: de (?:ventes?|ca|chiffre))? par jour (?:ca |cela )?(?:fait|font|donne|represente) combien (?:par|sur (?:un|le)|dans le|au) mois$`,
    ),
    (m) => ({
      titre: "Du jour au mois",
      texte: `${eur(lire(m[1]!).times(30))} pour 30 jours ouverts, ou ${eur(lire(m[1]!).times(26))} pour 26 jours, avec un jour de fermeture par semaine.`,
      detail: [],
    }),
  ],
  // « Prix au kilo si 250 grammes coûtent 4 € »
  [
    new RegExp(
      `^(?:quel (?:est le )?)?prix (?:au|du) (kilo|kg|litre)(?: si| pour| quand)? ${N} ?(g|grammes?|cl|ml) (?:coutent|coute|valent|vaut|sont|est|font|fait|a)(?: a| vendus?)? ?${N}${E}$`,
    ),
    (m) => {
      const poids = m[1] !== "litre";
      const parUnite = /^g/.test(m[3]!) ? 1000 : m[3] === "cl" ? 100 : 1000;
      const quantite = lire(m[2]!);
      if (poids !== /^g/.test(m[3]!) || quantite.isZero()) return null;
      return {
        titre: poids ? "Prix au kilo" : "Prix au litre",
        texte: `${eur(lire(m[4]!).div(quantite).times(parUnite))} le ${poids ? "kilo" : "litre"}.`,
        detail: [`${eur(lire(m[4]!))} ÷ ${dit(quantite)} ${m[3]} × ${dit(new D(parUnite))}`],
      };
    },
  ],
  // « Combien de portions dans 5 kg à 180 grammes »
  [
    new RegExp(
      `^combien (?:de |d )(?:portions?|parts?|assiettes?|steaks?|paves?)(?: \\w+){0,3}? (?:dans|avec|pour|sur) ${N} ?(kg|kilos?|g|grammes?)(?: (?:de |d )\\w+)? (?:a|de|avec) (?:des (?:portions|parts) de )?${N} ?g(?:rammes?)?(?: (?:la portion|par (?:portion|personne|assiette)|chacune?))?$`,
    ),
    (m) => {
      const total = lire(m[1]!).times(/^k/.test(m[2]!) ? 1000 : 1);
      const part = lire(m[3]!);
      if (part.isZero()) return null;
      const n = total.div(part).toDecimalPlaces(0, D.ROUND_DOWN);
      return {
        titre: "Nombre de portions",
        texte: `${pluriel(n, "portion")} de ${dit(part)} g, avant pertes (épluchage, parage, cuisson).`,
        detail: [`${dit(total)} g ÷ ${dit(part)} g, il reste ${dit(total.minus(n.times(part)))} g`],
      };
    },
  ],
  // « Remise de 10 % sur 45 € »
  [
    new RegExp(`^(?:une |avec )*(?:remise|reduction|rabais|ristourne|promo) de ${N} ?% (?:sur|de) ${N}${E}?${FIN}`),
    (m) => {
      const remise = lire(m[2]!).times(lire(m[1]!)).div(100);
      return {
        titre: "Remise",
        texte: `Il reste ${eur(lire(m[2]!).minus(remise))} à payer : la remise est de ${eur(remise)}.`,
        detail: [],
      };
    },
  ],
  // « Coefficient pour 70 % de marge »
  [
    new RegExp(
      `^(?:quel )?coef(?:ficient)? (?:multiplicateur )?(?:pour |avec |donne )(?:une marge de )?${N} ?%(?: de marge)?$`,
    ),
    (m) => {
      const marge = lire(m[1]!);
      if (marge.gte(100)) return null;
      const reste = new D(100).minus(marge);
      return {
        titre: "Coefficient",
        texte: `Coefficient ${dit(new D(100).div(reste))} : le prix de vente HT est le coût multiplié par ce nombre.`,
        detail: [`${dit(marge)} % de marge laissent ${dit(reste)} % pour le coût : 100 ÷ ${dit(reste)}`],
      };
    },
  ],
  // « Quel prix pour gagner 10 € sur un plat qui coûte 4 € »
  [
    new RegExp(
      `^(?:a )?(?:quel prix|combien)(?: (?:je |de |dois |faut |il |le |vendre |vends |mettre ))* ?(?:pour )?gagner ${N}${E} (?:sur|avec) (?:\\w+ ){1,3}(?:qui )?(?:me )?coute ${N}${E}?$`,
    ),
    (m) => {
      const ht = lire(m[1]!).plus(lire(m[2]!));
      return {
        titre: "Prix de vente",
        texte: `${eur(ht)} HT, soit ${eur(ht.times("1.1"))} TTC avec une TVA de 10 %.`,
        detail: [
          `${eur(lire(m[2]!))} de coût + ${eur(lire(m[1]!))} de marge. Le loyer, l'équipe et l'énergie restent à payer avec cette marge.`,
        ],
      };
    },
  ],
  // « Si je baisse mes prix de 5 %, je dois vendre combien en plus »
  [
    new RegExp(
      `^si (?:je |on )?(baisse|monte|augmente)(?: tous)? (?:mes |les |nos )prix de ${N} ?% (?:je |on |il )?(?:dois|doit|faut|peux|peut)(?: je)? (?:en )?(?:vendre |perdre )?combien(?: de (?:ventes|couverts|plats|clients))?(?: en)? (?:plus|moins)$`,
    ),
    (m) => {
      const p = lire(m[2]!);
      if (p.gte(100)) return null;
      const baisse = m[1] === "baisse";
      const k = baisse ? new D(100).minus(p) : new D(100).plus(p);
      const ecart = new D(100).div(k).minus(1).times(100).abs();
      return {
        titre: "Ventes à retrouver",
        texte: baisse
          ? `Il faut vendre ${dit(ecart, 1)} % de plus pour garder le même chiffre d'affaires. Pour garder le même bénéfice, il en faut davantage : chaque vente en plus consomme des marchandises.`
          : `Vous pouvez vendre jusqu'à ${dit(ecart, 1)} % de moins et garder le même chiffre d'affaires.`,
        detail: [`100 ÷ ${dit(k)} = ${dit(new D(100).div(k), 4)}`],
      };
    },
  ],
];

/** Un calcul dont la question donne tous les nombres ; `null` : la question demande autre chose. */
export function calculette(texte: string): Calcul | null {
  const q = texte.replace(/\s+/g, " ").trim();
  for (const [re, faire] of REGLES) {
    const m = re.exec(q);
    const c = m && faire(m);
    if (c) return c;
  }
  return null;
}
