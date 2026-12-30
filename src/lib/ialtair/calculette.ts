/**
 * Les calculs du quotidien dont tous les nombres sont dans la question : « 80 plats à 15 € », « 7 h 30 fois 5 jours »,
 * « prix au kilo si 250 g coûtent 4 € ». Aucune donnée lue, aucun flottant : `Money` et `D`.
 */
import { enChiffres } from "./nombres";
import { D, Money, formatEUR, toDecimal } from "@/lib/finance";
import { BENCHMARKS } from "@/lib/finance/explain";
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
const POSTE =
  "(matieres?(?: premieres?)?|marchandises?|food cost|cout matiere|nourriture|personnel|salaires?|masse salariale|equipe|loyer|charges?|frais)";
const NOM_POSTE = (n: string) =>
  /matiere|marchandise|food/.test(n) ? "marchandises" : /salaire|salariale|equipe/.test(n) ? "personnel" : n;
const FIN = "(?: (?:(?:ca |cela )?(?:fait|donne|represente|coute|font)|combien|quoi|en tout|au total))*$";
const DEBUT =
  "^(?:et |si |combien (?:font |fait |coutent |coute )?|j ai vendu |je vends |on vend |on a vendu |calcule )*";

type Regle = readonly [RegExp, (m: RegExpExecArray) => Calcul | null];
const QUI = "personnes?|salariee?s?|serveurs?|serveuses?|cuisiniers?|commis|plongeurs?|extras?|employee?s?";
/** « 13 € de l'heure pendant 7 heures pour 3 extras » : les trois nombres, dans n'importe quel ordre (CA15-52). */
function coutHeures(q: string): Calcul | null {
  let reste = q;
  const prendre = (re: string) => {
    const m = new RegExp(`(?<= |^)${re}(?= |$)`).exec(reste);
    if (m) reste = reste.replace(m[0], " ");
    return m?.[1] ?? null;
  };
  const taux = prendre(`${N}${E}(?: brut| net)?(?: de l | par | l |/| )h(?:eure)?(?: brut| net)?`);
  // « 3 extras 6 heures à 14 € » : avec des heures et des personnes, ce prix est celui de l'heure.
  const aLHeure =
    taux ?? (/ h(?:eures?)?(?= |$)|\dh/.test(q) ? prendre(`(?:a|payee?s?(?: a)?) ${N}${E}(?: brut| net)?`) : null);
  const h = aLHeure && prendre(`${N} ?h(?:eures?)?(?: chacune?)?`);
  const n = h && prendre(`${N} (?:${QUI})`);
  if (!aLHeure || !h || !n) return null;
  if (
    !/^(?: |a|et|si|je|on|paie|prends?|combien|coutent?|ca|cela|fait|payee?s?|pendant|pour|sur|avec|de|en|tout|total|au|me|x|fois|chacune?)*$/.test(
      reste,
    )
  )
    return null;
  const total = lire(n).times(lire(h));
  return {
    titre: "Coût de ces heures",
    texte: `${eur(total.times(lire(aLHeure)))} pour ${heures(total)} de travail, avant cotisations patronales.`,
    detail: [`${dit(lire(n))} × ${eur(lire(aLHeure))} × ${heures(lire(h))}`],
  };
}

/** Un taux donné par la question, jugé avec les repères d'ALTAIR ; le loyer suit l'usage courant de la profession. */
const TAUX_JUGES: readonly [RegExp, string, D][] = [
  [/personnel|salari|salaires|equipe/, "le personnel", BENCHMARKS.laborPct],
  [/matiere|food cost|marchandises/, "les marchandises", BENCHMARKS.materialPct],
  [/loyer/, "le loyer", new D(10)],
];

function jugerTaux(quoi: string | undefined, pct: string): Calcul | null {
  const juge = quoi && TAUX_JUGES.find(([re]) => re.test(quoi));
  if (!juge) return null;
  const [, nom, repere] = juge;
  const taux = lire(pct);
  const ecart = taux.minus(repere);
  return {
    titre: `${dit(taux)} % pour ${nom}`,
    texte: ecart.isZero()
      ? `C'est juste le repère courant : ${dit(repere)} % des ventes HT.`
      : ecart.gt(0)
        ? `C'est ${ecart.gt(5) ? "nettement " : ""}au-dessus du repère courant de ${dit(repere)} % des ventes HT : ${dit(ecart)} ${ecart.gte(2) ? "points" : "point"} de trop, soit ${eur(ecart.times(10))} pour 1 000 € de ventes.`
        : `C'est en dessous du repère courant de ${dit(repere)} % des ventes HT : c'est bien, si toutes les ${nom === "les marchandises" ? "factures" : "charges"} sont comptées.`,
    detail: ["Un repère de la profession, pas une norme : un quartier cher ou un service à table le font monter."],
  };
}

/** Le prix de vente qui laisse le repère courant de coût ; une boisson alcoolisée suit la TVA à 20 %. */
function prixAuRepere(quoi: string, cout: D): Calcul | null {
  if (cout.isZero()) return null;
  const alcool = /vin|bouteille|biere|champagne/.test(quoi);
  const ht = cout.times(100).div(BENCHMARKS.materialPct);
  const taux = alcool ? 20 : 10;
  return {
    titre: "Prix de vente au repère",
    texte: `Avec le repère courant de ${dit(BENCHMARKS.materialPct)} % de coût : ${eur(ht)} HT, soit ${eur(ht.times(100 + taux).div(100))} TTC avec une TVA de ${taux} %.`,
    detail: [
      `${eur(cout)} ÷ ${dit(BENCHMARKS.materialPct)} %. C'est un repère, pas un prix imposé : regardez aussi les prix autour de vous.`,
      ...(alcool ? ["Pour une bouteille chère, beaucoup prennent une marge plus basse en pourcentage."] : []),
    ],
  };
}

/** Montant, « ht » ou « ttc », taux : la TVA comprise dedans, ou à ajouter. */
const montantDeTva: Regle[1] = (m) => {
  const base = lire(m[1]!);
  const taux = lire(m[3]!);
  const tva = m[2] === "ht" ? base.times(taux).div(100) : base.minus(base.div(taux.div(100).plus(1)));
  return {
    titre: "TVA",
    texte: `${eur(tva)} de TVA ${m[2] === "ht" ? "à ajouter à" : "dans"} ${eur(base)} ${m[2]!.toUpperCase()} à ${dit(taux)} %.`,
    detail: [],
  };
};

/** Ce qu'il faut rembourser chaque mois : la formule des banques, sans assurance ni frais. */
function mensualite(prix: D, ans: D, taux: D): D {
  const mois = ans.times(12);
  const r = taux.div(1200);
  return r.isZero() ? prix.div(mois) : prix.times(r).div(new D(1).minus(new D(1).plus(r).pow(mois.negated())));
}
/** Sans taux dans la question : un exemple, dit comme tel. */
const TAUX_EXEMPLE = new D(4);
const CONTENANCES: Record<string, string> = { demi: "25", biere: "25", pinte: "50", galopin: "12.5" };

const REGLES: readonly Regle[] = [
  // « Combien de demis dans un fût de 30 litres ? », « combien de verres de 25 cl dans 30 litres ? » (tour 188).
  [
    new RegExp(
      `^combien (?:de |d )(?:(demi|biere|pinte|galopin)s?(?: pression)?|verres?)(?: (?:de |a )${N} ?cl)?(?: de \\w+)? (?:dans|avec|pour) (?:un |une |le |mon )?(?:fut |bidon |cubi |bib )?(?:de )?${N} ?(?:l|litres?)(?: de \\w+)?$`,
    ),
    (m) => {
      const verre = m[2] ? lire(m[2]) : m[1] ? toDecimal(CONTENANCES[m[1]]!) : null;
      if (!verre || verre.isZero()) return null;
      const total = lire(m[3]!).times(100);
      const n = total.div(verre).toDecimalPlaces(0, D.ROUND_DOWN);
      if (n.isZero()) return null;
      const reel = n.times("0.95").toDecimalPlaces(0, D.ROUND_DOWN);
      return {
        titre: "Verres par fût",
        texte: `${pluriel(n, "verre")} de ${dit(verre)} cl au plus. Comptez plutôt ${dit(reel)} avec 5 % de mousse et de pertes.`,
        detail: [`${dit(total)} cl ÷ ${dit(verre)} cl`],
      };
    },
  ],
  // « J'ai 3 500 € de factures et 5 000 sur le compte, ça passe ? » : les deux nombres sont dans la question (tour 188).
  ...(
    [
      [
        `${N}${E}? de (?:factures?|depenses|charges|salaires?|dettes?) (?:et|avec|pour) ${N}${E}? (?:sur le compte|en banque|a la banque|de cote|en caisse)`,
        1,
        2,
      ],
      [
        `${N}${E}? (?:sur le compte |en banque |a la banque |de cote )?et ${N}${E}? de (?:factures?|depenses|charges|salaires?|dettes?)(?: a payer)?`,
        2,
        1,
      ],
    ] as const
  ).map(([mots, du, avoir]): Regle => [
    new RegExp(
      `^(?:si )?(?:j ai |on a )${mots}(?: (?:ca passe|ca suffit|c est bon|ca va|il (?:me |nous )?reste combien|je peux payer|ca fait combien))?$`,
    ),
    (m) => {
      const [doit, a] = [lire(m[du]!), lire(m[avoir]!)];
      const reste = a.minus(doit);
      return {
        titre: "Calcul",
        texte: reste.isNegative()
          ? `Non : il manque ${eur(reste.abs())}.`
          : `Oui, il reste ${eur(reste)} une fois tout payé. Pensez à la TVA, aux salaires et au loyer qui arrivent.`,
        detail: [`${eur(a)} − ${eur(doit)}`],
      };
    },
  ]),
  // « Une bouteille achetée 8 €, je la vends combien ? » : la boisson suit la TVA de l'alcool.
  [
    new RegExp(
      `^(?:j ai |(?:je |on )(?:paie|paye|achete|touche) )?(?:un |une |mon |ma |la |le )?(vin|bouteille|biere|champagne|plat|dessert|produit)(?: de (vin|biere|champagne|rouge|blanc|rose))? (?:(?:achetee?|payee?|a|me coute|qui coute) )?${N} ?(?:€|euros?)(?: ht)? (?:(?:je |on )(?:le |la |l )?(?:vends?|vend|mets?|affiche|dois (?:le |la )?(?:vendre|mettre)|facture)(?: a)? combien|(?:a )?combien (?:je |on )?(?:le |la )?(?:vends?|vend|vendre)|quel prix(?: de vente)?)$`,
    ),
    (m) => prixAuRepere(m[1]!, lire(m[3]!)),
  ],
  // « Quel prix pour un plat qui coûte 4,50 ? », « quel prix de vente pour un plat à 4,50 € de matière »
  [
    new RegExp(
      `^(?:a )?(?:quel prix|combien)(?: (?:de vente|je vends?|je dois vendre|dois je vendre|il faut vendre|faut il vendre|vendre|mettre|afficher))? (?:pour )?(?:un |une )(vin|bouteille|biere|champagne|plat|dessert|produit)(?: de (vin|biere|champagne|rouge|blanc|rose))? (?:a|(?:qui )?(?:me |m )?(?:coute|revient a|a coute)) ${N} ?(?:€|euros?)?(?: ht)?(?: de (?:matieres?|cout|marchandises?))?$`,
    ),
    (m) => prixAuRepere(m[1]!, lire(m[3]!)),
  ],
  // « Une entrecôte achetée 7 euros, je la vends combien ? »
  [
    new RegExp(
      `^(?:un |une )([a-z]{4,}) (?:achetee?|payee?) ${N} ?(?:€|euros?)(?: ht)? (?:je |on )(?:la |le |l )?(?:vends?|vend|mets?) (?:a )?combien$`,
    ),
    (m) => prixAuRepere(m[1]!, lire(m[2]!)),
  ],
  // « Combien de pizzas pour faire 1 000 € si je les vends 12 € ? »
  [
    new RegExp(
      `^(?:il (?:me )?faut (?:vendre )?|je dois vendre )?combien (?:de |d )([a-z]{3,}(?: [a-z]{3,})?) (?:(?:je dois|dois je|faut il|il faut) )?(?:vendre )?(?:pour (?:faire|avoir|atteindre|gagner|encaisser)) ${N} ?(?:€|euros?)(?: de (?:ca|chiffre|ventes))? (?:si (?:je |on )(?:les |la |le )?(?:vends?|vend) |a |vendue?s? |au prix de )(?:a )?${N} ?(?:€|euros?)(?: (?:piece|l unite|chacune?))?$`,
    ),
    (m) => {
      const prix = lire(m[3]!);
      if (prix.isZero()) return null;
      const n = lire(m[2]!).div(prix).toDecimalPlaces(0, D.ROUND_UP);
      return {
        titre: `Pour vendre ${eur(lire(m[2]!))}`,
        texte: `${dit(n)} ${m[1]} à ${eur(prix)} pièce.`,
        detail: [
          `${eur(lire(m[2]!))} ÷ ${eur(prix)}, arrondi au-dessus.`,
          "C'est le chiffre des ventes, pas ce qu'il vous reste.",
        ],
      };
    },
  ],
  // « Mon loyer est de 4 500 €, c'est trop ? » : les ventes qu'il faut pour que ce loyer reste au repère.
  [
    new RegExp(
      `^(?=.*(?<= |^)(?:trop|normal|cher|eleve|bien|correct|raisonnable|beaucoup|vende|vendre|faire)(?= |$))(?:je (?:paie|paye) |j ai )?(?:un |mon |le )?(?:loyer (?:est |a )?(?:de |a )?${N} ?(?:€|euros?)|${N} ?(?:€|euros?) (?:de |d )loyer)(?: par mois| mensuel| ht)*(?: (?:c est|est ce que c est|est ce|trop|normal|cher|eleve|bien|correct|raisonnable|beaucoup|un peu|(?:(?:il )?(?:faut|faudrait) (?:que )?(?:je |on )?|(?:je|on) (?:dois|doit) )?(?:vende?|vendre|faire|fasse) combien(?: (?:par mois|de (?:ventes|ca)))?|combien (?:je dois|il faut|faut il|dois je) (?:vendre|faire)))*$`,
    ),
    (m) => {
      const loyer = lire((m[1] ?? m[2])!);
      if (loyer.isZero()) return null;
      return {
        titre: `Un loyer de ${eur(loyer)} par mois`,
        texte: `Tout dépend de vos ventes : il reste au repère courant de 10 % si vous faites au moins ${eur(loyer.times(10))} HT de ventes par mois.`,
        detail: [
          "Un repère de la profession, pas une norme : un quartier cher le fait monter.",
          "Pour votre part réelle, demandez « Mon loyer représente combien du CA ? ».",
        ],
      };
    },
  ],
  // « Mon coût matière est à 41 %, je fais quoi ? » : ce taux face au repère, puis par où commencer.
  [
    new RegExp(
      `^(?:j ai )?(?:un |une |mon |ma |mes |le |la |les )?(loyer|masse salariale|personnel|couts? (?:de )?matieres?|food cost|ratio (?:matiere|personnel)) (?:est |sont |monte |passe |arrive |tourne )?(?:a |de |autour de )?${N} ?%(?: de mon ca| du ca| des ventes)?(?: alors)? (?:que faire|quoi faire|que dois je faire|(?:je|on) (?:fais|fait|dois faire|doit faire) quoi|comment (?:faire|reagir|baisser|je fais))$`,
    ),
    (m) => {
      const juge = jugerTaux(m[1], m[2]!);
      return juge && /au-dessus/.test(juge.texte)
        ? {
            ...juge,
            detail: [
              ...(juge.detail ?? []),
              "Pour commencer : demandez « Comment baisser mes charges ? » ou « Quels prix ont augmenté ? », les réponses partent de vos chiffres.",
            ],
          }
        : juge;
    },
  ],
  // « C'est normal 38 % de masse salariale ? », « 32 % de coût matière c'est bien ? », « un loyer à 12 % du chiffre »
  [
    new RegExp(
      `^(?=.*(?<= |^)(?:normal|bien|bon|correct|trop|eleve|raisonnable|beaucoup|mauvais)(?= |$))(?:c est |est ce que c est |est ce que )?(?:normal |bien |bon |correct |trop |beaucoup |raisonnable )?(?:d avoir |que |un |une |mon |ma |le |la )?(?:(loyer|masse salariale|personnel|cout matiere|food cost|ratio (?:matiere|personnel)) (?:est |represente |fait )?(?:a |de )?)?${N} ?%(?: de | d | en )?(loyer|masse salariale|(?:charges de |cout du |frais de )?personnel|salaires|cout (?:de )?matieres?|matieres?|food cost|marchandises)?(?: (?:du |de |mon |sur |le )*(?:ca|chiffre(?: d affaires)?|ventes))?(?: (?:c est|est ce que c est|ca va|est|trop|normal|bien|bon|correct|eleve|raisonnable|beaucoup|mauvais))*$`,
    ),
    (m) => jugerTaux(m[1] ?? m[3], m[2]!),
  ],
  // « Un loyer à 12 % ? », « je paie 12 % de loyer » : le même repère, sans « c'est normal ».
  [
    new RegExp(
      `^(?:et )?(?:(?:un |une |mon |ma |le |la )?(loyer|masse salariale|personnel|cout matiere|food cost) (?:a|de|est a) ${N} ?%|(?:je (?:paie|paye|suis a) |j ai |et )?${N} ?% (?:de |d )(loyer|masse salariale|personnel|cout matiere|food cost))(?: (?:du |de |mon |sur |le )*(?:ca|chiffre(?: d affaires)?|ventes))?$`,
    ),
    (m) => jugerTaux(m[1] ?? m[4], m[2] ?? m[3]!),
  ],
  // « Combien de litres pour 80 verres de 12 cl ? », « … de bouteilles … »
  [
    new RegExp(
      `^(?:il (?:me )?faut )?combien (?:de |d )(litres?|bouteilles?)(?: de \\w+)? (?:il (?:me )?faut )?(?:pour|dans|avec) ${N} (?:verres?|coupes?|flutes?|personnes?|portions?)(?: de \\w+)? (?:de |a )${N} ?cl$`,
    ),
    (m) => {
      const litres = lire(m[2]!).times(lire(m[3]!)).div(100);
      if (litres.isZero()) return null;
      const n = litres.div("0.75").toDecimalPlaces(0, D.ROUND_UP);
      return {
        titre: "Quantité à prévoir",
        texte: `${dit(litres)} litres, soit ${pluriel(n, "bouteille")} de 75 cl.`,
        detail: [
          `${dit(lire(m[2]!))} × ${dit(lire(m[3]!))} cl = ${dit(litres.times(100))} cl`,
          "Prévoyez un peu plus pour les pertes.",
        ],
      };
    },
  ],
  // « Un extra payé 13 € de l'heure pendant 6 heures » : le brut et les congés payés, jamais les cotisations (C15-2454).
  [
    new RegExp(
      `^(?:combien (?:me )?(?:coute|coutera|couterait) )?(un|une|deux|trois|quatre|cinq|\\d{1,2}) extras? (?:payee?s? |a )(?:a )?${N}${E}(?: brut)?(?: (?:de l |par |l )h(?:eure)?)? (?:pendant |pour |sur |et )?${N} ?h(?:eures?)?(?: (?:ca (?:me )?)?(?:coute|fait)(?:nt)? combien)?$`,
    ),
    (m) => {
      const ecrits: Record<string, string> = { un: "1", une: "1", deux: "2", trois: "3", quatre: "4", cinq: "5" };
      const n = lire(ecrits[m[1]!] ?? m[1]!);
      const brut = n.times(lire(m[2]!)).times(lire(m[3]!));
      if (brut.isZero()) return null;
      return {
        titre: "Coût d'un extra",
        texte: `${eur(brut)} pour ${dit(n.times(lire(m[3]!)))} h de travail, soit ${eur(brut.times(110).div(100))} brut avec 10 % de congés payés, avant cotisations patronales.`,
        detail: [
          `${n.eq(1) ? "" : `${dit(n)} × `}${dit(lire(m[3]!))} h × ${eur(lire(m[2]!))} = ${eur(brut)} brut, plus 10 % de congés payés`,
          "Je ne compte ni les cotisations, ni les repas, ni les heures de nuit : votre cabinet de paie donne le coût exact.",
        ],
      };
    },
  ],
  // « Combien d'œufs pour 40 omelettes ? » : deux ou trois œufs par omelette.
  [
    new RegExp(
      `^(?:il (?:me )?faut )?combien d (?:oeufs?|ufs?) (?:il (?:me )?faut |faut il |je prevois |prevoir )?pour (?:faire )?${N} omelettes?$`,
    ),
    (m) => {
      const n = lire(m[1]!);
      return n.isZero()
        ? null
        : {
            titre: "Œufs à prévoir",
            texte: `Entre ${dit(n.times(2))} et ${dit(n.times(3))} œufs.`,
            detail: [
              `${dit(n)} omelettes × 2 œufs, ou × 3 œufs pour une grande omelette.`,
              "C'est un usage courant : la quantité de votre fiche technique passe avant.",
            ],
          };
    },
  ],
  // « Un menu à 25 €, quel coût matière ? », « comment faire un menu à 25 euros ? » : ce que peuvent coûter les ingrédients.
  [
    new RegExp(
      `^(?:comment (?:faire|composer|construire|calculer) |je veux faire |on veut faire )(?:un |une |mon )(menu|formule|plat)(?: \\w+)? (?:est )?a ${N}${E}(?: ttc)?$|^(?:un |une |mon |ma |le |la )?(menu|formule|plat)(?: du (?:jour|midi|soir))? (?:est |vendue? |affichee? )?a ${N}${E}(?: ttc)? (?:quel (?:cout matiere|cout|budget)|combien (?:pour les |d |en )(?:ingredients?|matiere|marchandises?)|(?:il |ca )(?:doit|peut) (?:me )?couter combien|combien (?:il |ca )(?:doit|peut) (?:me )?couter)(?: (?:maximum|max|au plus))?$`,
    ),
    (m) => {
      const ttc = lire((m[2] ?? m[4])!);
      if (ttc.isZero()) return null;
      const ht = ttc.times(100).div(110);
      return {
        titre: "Ce que peuvent coûter les ingrédients",
        texte: `Au plus ${eur(ht.times(BENCHMARKS.materialPct).div(100))} HT d'ingrédients, au repère courant de ${dit(BENCHMARKS.materialPct)} %.`,
        detail: [
          `${eur(ttc)} TTC font ${eur(ht)} HT avec 10 % de TVA. ${eur(ht)} × ${dit(BENCHMARKS.materialPct)} %`,
          "Partagez ce montant entre l'entrée, le plat et le dessert. Une boisson alcoolisée comprise se compte à part, avec 20 % de TVA.",
        ],
      };
    },
  ],
  // « Combien de kilos de viande pour 80 personnes à 180 g ? »
  [
    new RegExp(
      `^(?:il (?:me )?faut )?combien (?:de |d )?(?:kg|kilos?|grammes?|viande|poisson|\\w+)(?: (?:de |d )\\w+(?: \\w+)?)? (?:il (?:me )?faut |je prevois |prevoir |commander |acheter )?(?:pour|avec) ${N} (?:personnes?|couverts?|clients?|invites?|portions?|assiettes?|parts?)(?: (?:de |a |avec )| )${N} ?(?:g|gr|grammes?)(?: (?:chacun|par (?:personne|tete|client|assiette|portion)))?$`,
    ),
    (m) => {
      const grammes = lire(m[1]!).times(lire(m[2]!));
      return grammes.isZero()
        ? null
        : {
            titre: "Quantité à prévoir",
            texte: `${dit(grammes.div(1000))} kg.`,
            detail: [
              `${dit(lire(m[1]!))} × ${dit(lire(m[2]!))} g = ${dit(grammes)} g`,
              "C'est le poids dans l'assiette : prévoyez plus pour l'épluchage, le parage et la cuisson.",
            ],
          };
    },
  ],
  // « Combien de bouteilles pour 40 personnes à deux verres ? » : 6 verres de 12,5 cl par bouteille (CA15-58).
  [
    new RegExp(
      `^(?:il (?:me )?faut )?combien de bouteilles(?: de (?:vin|blanc|rouge|rose|champagne))? (?:il (?:me )?faut |je prevois |prevoir )?(?:pour|avec) ${N} (?:personnes?|couverts?|clients?|invites?)(?: (?:a |avec |et )?(${N}|un|deux|trois|quatre) verres?(?: (?:chacun|par personne|par tete|par client))?)?$`,
    ),
    (m) => {
      const ecrits: Record<string, string> = { un: "1", deux: "2", trois: "3", quatre: "4" };
      const verres = m[2] ? lire(ecrits[m[2]] ?? m[2]) : new D(2);
      const total = lire(m[1]!).times(verres);
      if (total.isZero()) return null;
      return {
        titre: "Bouteilles à prévoir",
        texte: `${pluriel(total.div(6).toDecimalPlaces(0, D.ROUND_UP), "bouteille")} de 75 cl, avec ${pluriel(verres, "verre")} de 12,5 cl par personne.`,
        detail: [
          `${dit(lire(m[1]!))} × ${dit(verres)} = ${pluriel(total, "verre")}, 6 par bouteille`,
          ...(m[2] ? [] : ["Deux verres par personne est une hypothèse : dites-moi combien vous en comptez."]),
        ],
      };
    },
  ],
  // « 35 heures à 13,50 €, ça fait combien par mois ? » : 52 semaines sur 12 mois, comme sur un bulletin.
  [
    new RegExp(
      `^(?:un |une )?(?:contrat |temps plein |salarie |cdi |cdd )*(?:de |a )?${N} ?h(?:eures?)?(?: (?:par|la) semaine)? (?:payee?s? )?(?:a )?${N}${E}(?: brut| net)?(?: (?:de l |par |l )h(?:eure)?)?(?: brut| net)? (?:(?:ca |cela )?(?:fait|donne|represente) )?(?:combien |quoi |quel salaire )?(?:par|au) mois(?: (?:ca |cela )?(?:fait|donne) combien)?$`,
    ),
    (m) => {
      const h = lire(m[1]!),
        taux = lire(m[2]!);
      if (h.isZero() || h.gt(48) || taux.gt(200)) return null;
      const base = D.min(h, 35).times(52).div(12);
      return {
        titre: "Salaire du mois",
        texte: `Environ ${eur(base.times(taux))} par mois pour ${dit(D.min(h, 35))} h par semaine${h.gt(35) ? ", plus les heures au-delà de 35, qui sont majorées" : ""}. Avant cotisations patronales.`,
        detail: [`${dit(D.min(h, 35))} h × 52 ÷ 12 = ${dit(base)} h par mois, × ${eur(taux)}`],
      };
    },
  ],
  // « 40 burgers par jour à 15 €, ça fait combien par mois ? »
  [
    new RegExp(
      `^(?:si )?(?:(?:je |on |nous )(?:vends?|vendons|fais|fait) )?${N} ((?!(?:heures?|jours?) )[a-z]{3,}) (?:par jour |chaque jour |a ${N}${E} (?:par jour|chaque jour)|)(?:a ${N}${E})?(?: (ht|ttc))?(?: (?:(?:ca |cela )?(?:fait|donne|rapporte) )?combien (?:par|au|en) (mois|semaine|an))?$`,
    ),
    (m) => {
      const prix = m[3] ?? m[4];
      if (!prix || !/(?:par|chaque) jour/.test(m[0]) || (m[3] && m[4])) return null;
      const jour = lire(m[1]!).times(lire(prix));
      const [six, sept, nom] =
        m[6] === "an" ? [312, 365, "an"] : m[6] === "semaine" ? [6, 7, "semaine"] : [26, 30, "mois"];
      return {
        titre: "Ventes prévues",
        texte: `${eur(jour)} par jour${m[5] ? ` ${m[5].toUpperCase()}` : ""}, soit ${eur(jour.times(six))} par ${nom} avec ${six} jours ouverts, ou ${eur(jour.times(sept))} avec ${sept} jours.`,
        detail: [
          `${dit(lire(m[1]!))} × ${eur(lire(prix))} = ${eur(jour)}`,
          "C'est du chiffre d'affaires, pas du bénéfice.",
        ],
      };
    },
  ],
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
      `${DEBUT}${N} (?!(?:h|heures?|%|€|euros?|personnes?|kg|kilos?|g|grammes?|jours?|mois|ans?) )([a-z]{3,}) (?:a |payee?s? )${N}${E}(?: (ht|ttc))?${FIN}`,
    ),
    (m) => ({
      titre: "Total",
      texte: `${dit(lire(m[1]!))} ${m[2]} à ${eur(lire(m[3]!))} font ${eur(lire(m[1]!).times(lire(m[3]!)))}${m[4] ? ` ${m[4].toUpperCase()}` : ""}.`,
      detail: [],
    }),
  ],
  // « Combien de burgers à 16 € pour faire 2 000 € »
  [
    new RegExp(
      `^(?:il (?:me )?faut (?:vendre )?|je dois vendre )?combien (?:(?:il (?:me )?faut|faut il|je dois|dois je|on doit) (?:vendre )?)?(?:de |d )((?!(?:couverts?|clients?|personnes?|heures?|jours?)(?= ))[a-z]{3,}(?: [a-z]{3,})?) a ${N}${E}(?: (ht|ttc))? (?:pour|il faut vendre pour) (faire|atteindre|encaisser|avoir|vendre|rembourser|payer|amortir|financer) (?:(?:un|une|mon|ma|le|la|les|mes) (?:[a-z]+ ){1,3}(?:de|a|d) )?${N}${E}(?: (ht|ttc))?$`,
    ),
    (m) => {
      const prix = lire(m[2]!);
      if (prix.isZero() || (m[3] && m[6] && m[3] !== m[6])) return null;
      return {
        titre: "Quantité à vendre",
        texte: `${dit(lire(m[5]!).div(prix).toDecimalPlaces(0, D.ROUND_UP))} ${m[1]} à ${eur(prix)} pour faire ${eur(lire(m[5]!))} de ventes.${/^(?:faire|atteindre|encaisser|avoir|vendre)$/.test(m[4]!) ? "" : " Les marchandises et la TVA sont comprises dans ce prix : pour payer la dépense avec ce qui reste, il en faut davantage."}`,
        detail: ["C'est du chiffre d'affaires, pas du bénéfice."],
      };
    },
  ],
  // « Un crédit de 30 000 € sur 5 ans (à 4 %), ça fait combien par mois »
  [
    new RegExp(
      `^(?:(?:quelle (?:est la |sera la )?|calcule(?:r|z)? (?:la )?|la )?mensualites? (?:pour |de |d )?|avec |pour |si je prends )?(?:un |mon |l )?(?:(?:credit|pret|emprunt)(?: (?:bancaire|pro|professionnel))? (?:de )?|(?<=mensualites? (?:pour |de |d )))${N}${E}?(?: (?:a|avec) ${N} ?%)? (?:(?:sur|pendant) )?${N} (ans?|mois)(?: (?:(?:a|avec) (?:un taux de )?)?${N} ?%)?(?: (?:ca |cela )?(?:fait|coute|represente|donne) (?:combien|quoi|quelle mensualite)(?: par mois)?| quelle mensualite| combien par mois)*$`,
    ),
    (m) => {
      const [capital, duree] = [lire(m[1]!), lire(m[3]!)];
      const n = duree.times(m[4]!.startsWith("an") ? 12 : 1);
      if (n.lt(1) || n.gt(480) || !n.isInteger()) return null;
      const taux = m[2] ?? m[5];
      const t = taux ? lire(taux).div(1200) : null;
      if (!t || t.isZero())
        return {
          titre: "Mensualité d'un crédit",
          texte: `${eur(capital.div(n))} par mois sur ${dit(n)} mois, sans compter les intérêts ni l'assurance.`,
          detail: [
            `${eur(capital)} ÷ ${dit(n)} mois`,
            "Donnez le taux pour les compter : « crédit de 30 000 € sur 5 ans à 4 % ».",
          ],
        };
      const mois = capital.times(t).div(new D(1).minus(t.plus(1).pow(n.negated())));
      const total = mois.toDecimalPlaces(2, D.ROUND_HALF_UP).times(n);
      return {
        titre: "Mensualité d'un crédit",
        texte: `${eur(mois)} par mois, sans l'assurance. Les intérêts coûtent environ ${eur(total.minus(capital))} en tout.`,
        detail: [`${eur(capital)} sur ${dit(n)} mois à ${dit(lire(taux!))} % par an, mensualités égales`],
      };
    },
  ],
  // « Un prêt de 30 000 €, je rembourse combien par mois ? », « emprunter 30 000 € sur 5 ans à 4 % » (tour 188).
  [
    new RegExp(
      `^(?=.*(?<= |^)(?:rembours\\w*|mensualites?|par mois|ans|annees)(?= |$))(?:(?:si )?(?:je|on) (?:veux |voudrais |veut |vais )?(?:emprunte|emprunter|prends?|prendre|fais|faire|demande|demander)? ?)?(?:emprunte[rz]? )?(?:un |le |mon )?(?:pret|emprunt|credit)? ?(?:bancaire )?(?:de |d )?${N}${E}(?: (?:sur|pendant|en) (\\d{1,2}) (?:ans|annees))?(?: (?:a|avec un taux de) ${N} ?(?:%|pour ?cent))?(?: (?:sur|pendant|en) (\\d{1,2}) (?:ans|annees))?(?: (?:(?:je |on )?(?:vais |va |dois |doit )?rembours\\w*(?: combien)?(?: par mois| chaque mois)?|(?:quelle |quelle est la |c est quoi la |la )?mensualites?|(?:ca (?:fait|coute) )?combien par mois))?$`,
    ),
    (m) => {
      const prix = lire(m[1]!);
      const dits = m[2] ?? m[4];
      if (prix.lt(500) || (dits && toDecimal(dits).isZero())) return null;
      const taux = m[3] ? lire(m[3]) : TAUX_EXEMPLE;
      if (taux.gt(30)) return null;
      const durees = dits ? [toDecimal(dits)] : [new D(3), new D(5), new D(7)];
      const lignes = durees.map((ans) => {
        const parMois = mensualite(prix, ans, taux);
        return { ans, parMois, interets: parMois.times(ans).times(12).minus(prix) };
      });
      const milieu = lignes[lignes.length > 1 ? 1 : 0]!;
      return {
        titre: "Remboursement d'un prêt",
        ...(m[3] ? {} : { exemple: true as const }),
        texte: `Environ ${eur(milieu.parMois)} par mois pendant ${dit(milieu.ans)} ans, à ${dit(taux)} % par an${m[3] ? "" : " (un taux d'exemple : prenez celui de votre banque)"}. S'y ajoutent l'assurance et les frais de dossier.`,
        detail: lignes.map(
          (l) => `Sur ${dit(l.ans)} ans : ${eur(l.parMois)} par mois, dont ${eur(l.interets)} d'intérêts en tout`,
        ),
      };
    },
  ],
  // « Combien de temps pour rembourser un prêt de 50 000 à 1 000 par mois ? »
  [
    new RegExp(
      `^(?:combien de (?:temps|mois) (?:il )?(?:me |nous )?(?:faut|faudra|faudrait)?(?: t il)? ?pour |en combien de (?:temps|mois) (?:je |on )?)?rembourser? (?:un |mon |le )?(?:credit |pret |emprunt )?(?:de )?${N}${E}? (?:a|avec|en payant|en versant) ${N}${E}? (?:par|chaque) mois(?: (?:il faut |ca prend )?combien de (?:temps|mois))?$`,
    ),
    (m) => {
      if (!/combien/.test(m[0])) return null;
      const [capital, parMois] = [lire(m[1]!), lire(m[2]!)];
      if (parMois.isZero()) return null;
      const n = capital.div(parMois).toDecimalPlaces(0, D.ROUND_UP);
      const ans = n.div(12).toDecimalPlaces(1);
      return {
        titre: "Temps pour rembourser",
        texte: `${dit(n)} mois${n.gte(12) ? `, soit environ ${dit(ans)} ${ans.gte(2) ? "ans" : "an"}` : ""}, sans compter les intérêts : avec un taux, il faut plus longtemps.`,
        detail: [`${eur(capital)} ÷ ${eur(parMois)} par mois`],
      };
    },
  ],
  // « Le quart de 3 200 € », « la moitié de 850 »
  [
    new RegExp(
      `^(?:combien (?:fait|font) )?(?:le |la |les )?(quart|tiers|moitie|double|triple|dixieme) de ${N}${E}?${FIN}`,
    ),
    (m) => {
      const v = lire(m[2]!);
      const [f, div] = {
        quart: [1, 4],
        tiers: [1, 3],
        moitie: [1, 2],
        double: [2, 1],
        triple: [3, 1],
        dixieme: [1, 10],
      }[m[1]!] as [number, number];
      return { titre: "Calcul", texte: `${eur(v.times(f).div(div))}.`, detail: [] };
    },
  ],
  // « 4 € fois 3,5 »
  [
    new RegExp(`${DEBUT}${N}${E} (?:fois|x) ${N}${FIN}`),
    (m) => ({
      titre: "Total",
      texte: `${eur(lire(m[1]!))} × ${dit(lire(m[2]!), 4)} = ${eur(lire(m[1]!).times(lire(m[2]!)))}.`,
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
      `^combien (?:de |d )(?:portions?|parts?|assiettes?|steaks?|paves?)(?: \\w+){0,3}? (?:dans|avec|pour|sur) ${N} ?(kg|kilos?|g|grammes?)(?: (?:de |d )\\w+)? (?:a|de|avec) (?:des (?:portions|parts) de )?${N} ?g(?:rammes?)?(?: (?:la portion|par (?:portion|personne|assiette)|chacune?))?(?: (?:avec|et) (\\d{1,2}) ?(?:%|pour ?cent) (?:de |d )?(?:pertes?|dechets?|parage|epluchage))?$`,
    ),
    (m) => {
      // « Avec 15 % de perte » : le poids qui reste, et le résultat dit que la perte est déjà retirée.
      const brut = lire(m[1]!).times(/^k/.test(m[2]!) ? 1000 : 1);
      const total = m[4] ? brut.times(100 - Number(m[4])).div(100) : brut;
      const part = lire(m[3]!);
      if (part.isZero()) return null;
      const n = total.div(part).toDecimalPlaces(0, D.ROUND_DOWN);
      return {
        titre: "Nombre de portions",
        texte: `${pluriel(n, "portion")} de ${dit(part)} g, ${m[4] ? `une fois ${m[4]} % de pertes retirés` : "avant pertes (épluchage, parage, cuisson)"}.`,
        detail: [
          ...(m[4] ? [`${dit(brut)} g moins ${m[4]} % : ${dit(total)} g`] : []),
          `${dit(total)} g ÷ ${dit(part)} g, il reste ${dit(total.minus(n.times(part)))} g`,
        ],
      };
    },
  ],
  // « Payer un four de 5 000 € en 3 fois » : chaque paiement, sans les frais que personne ne m'a donnés (C15-1009).
  [
    new RegExp(
      `^(?:(?:je (?:peux|veux)|on peut|si je|combien (?:par mois )?(?:pour|si je)) )?(?:payer|paie|paye|acheter|achete|regler) (?:\\w+ ){0,5}?${N}${E} en (\\d{1,2}|deux|trois|quatre|dix|douze) fois(?: sans frais)?$`,
    ),
    (m) => {
      const n = { deux: 2, trois: 3, quatre: 4, dix: 10, douze: 12 }[m[2]!] ?? Number(m[2]);
      if (n < 2) return null;
      return {
        titre: `Paiement en ${n} fois`,
        texte: `${n} paiements d'environ ${eur(lire(m[1]!).div(n))}, sans frais. Demandez le total écrit avant de signer : des frais ou des intérêts s'ajoutent parfois.`,
        detail: [`${eur(lire(m[1]!))} ÷ ${n}`],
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
  // « Un plat à 15 € TTC avec 30 % de coût matière, je peux dépenser combien », « combien doit me coûter un plat vendu 20 € »
  [
    new RegExp(
      `^(?:combien (?:doit|peut|devrait) (?:me )?couter (?:un |une |ce |mon )?(?:\\w+ ){1,2}|cout (?:matiere )?max(?:imum|imal)? (?:pour |d )(?:un |une )?(?:\\w+ ){1,2}|(?:un |une )?(?:\\w+ ){1,2})(?:vendue? |a )+${N}${E}(?: (ht|ttc))?(?: (?:avec |pour |a )${N} ?%(?: de (?:cout matiere|matiere|food cost|cout))?)?(?: (?:je |on )(?:peux|peut|dois) (?:depenser|mettre|acheter|payer) combien(?: de (?:matiere|marchandises?))?| (?:(?:il |ca )?(?:me )?|(?:il )?doit (?:me )?)cout(?:er|e) combien)?$`,
    ),
    (m) => {
      const demande = /coute|cout (?:matiere )?max|depenser|mettre|acheter|payer/.test(m[0]);
      if (!demande) return null;
      const taux = m[3] ? lire(m[3]) : BENCHMARKS.materialPct;
      const ht = m[2] === "ht" ? lire(m[1]!) : lire(m[1]!).div("1.1");
      return {
        titre: "Coût matière à ne pas dépasser",
        texte: `${eur(ht.times(taux).div(100))} HT de marchandises au plus, pour rester à ${dit(taux)} % de coût matière.`,
        detail: [
          m[2] === "ht"
            ? `Prix de vente : ${eur(ht)} HT`
            : `Prix de vente : ${eur(lire(m[1]!))} TTC, soit ${eur(ht)} HT avec une TVA de 10 %`,
          ...(m[3] ? [] : ["30 % est le repère courant, pas une règle : écrivez votre taux pour le changer."]),
        ],
      };
    },
  ],
  // « 1 200 € de charges et 65 % de marge, il faut vendre combien »
  [
    new RegExp(
      `^(?:avec |j ai |si j ai |pour )?${N}${E}(?: de)? (?:charges?|frais|couts?)(?: fixes)?(?: par mois)? (?:et |avec )(?:une marge (?:de |a ))?${N} ?%(?: de marge)? (?:(?:combien )?(?:je |il |on )?(?:dois|doit|faut)(?: je| il)? (?:vendre|faire)(?: combien)?|combien (?:vendre|de ventes))$`,
    ),
    (m) => {
      const marge = lire(m[2]!);
      if (marge.isZero() || marge.gt(100)) return null;
      return {
        titre: "Ventes à faire",
        texte: `${eur(lire(m[1]!).div(marge).times(100))} HT de ventes pour couvrir ${eur(lire(m[1]!))} de charges.`,
        detail: [`${eur(lire(m[1]!))} ÷ ${dit(marge)} % de marge`],
      };
    },
  ],
  // « 180 € de recette pour 12 couverts, ça fait quel ticket moyen »
  [
    new RegExp(
      `^(?:(?:j ai|on a|nous avons) (?:fait|encaisse|vendu) (?:pour )?)?${N}${E}(?: (ht|ttc))?(?: de (?:recettes?|ventes?|ca|chiffre))? (?:pour|avec|sur|a) ${N} (?:couverts?|clients?|personnes?|tables?)(?: (?:ca |cela )?(?:fait|donne) (?:quel (?:ticket|panier)(?: moyen)?|combien(?: par (?:couvert|client|personne|tete|table))?)| (?:quel )?(?:ticket|panier) moyen)?$`,
    ),
    (m) => {
      const n = lire(m[3]!);
      if (n.isZero()) return null;
      return {
        titre: "Montant par personne",
        texte: `${eur(lire(m[1]!).div(n))}${m[2] ? ` ${m[2].toUpperCase()}` : ""} chacun.`,
        detail: [`${eur(lire(m[1]!))} ÷ ${dit(n)}`],
      };
    },
  ],
  // « Combien de tables pour 80 personnes ? » (C15-1521).
  [
    new RegExp(
      "^(?:il (?:me )?faut )?combien de tables (?:il (?:me )?faut )?(?:pour|avec) (\\d{1,3}) (?:personnes?|couverts?|clients?|invites?)$",
    ),
    (m) => {
      const n = Number(m[1]);
      if (!n) return null;
      return {
        titre: "Nombre de tables",
        texte: `${Math.ceil(n / 4)} tables de 4, ou ${Math.ceil(n / 6)} tables de 6, pour ${n} personnes en une seule fois.`,
        detail: [
          `${n} ÷ 4 et ${n} ÷ 6, arrondis au-dessus`,
          "Avec des couples, il en faut davantage : une table de 4 prend souvent 2 personnes.",
        ],
      };
    },
  ],
  // « Partager 450 € de pourboires entre 6 »
  [
    new RegExp(
      `^(?:je |on )?(?:partager?|diviser?|repartir|partage|divise|repartis) ${N}${E}?(?: de \\w+)? (?:entre|par|en) ${N}(?: (?:personnes?|salaries?|serveurs?|employes?|parts?))?${FIN}`,
    ),
    (m) => {
      const n = lire(m[2]!);
      return n.isZero()
        ? null
        : {
            titre: "Partage",
            texte: `${eur(lire(m[1]!).div(n))} chacun.`,
            detail: [`${eur(lire(m[1]!))} ÷ ${dit(n)}`],
          };
    },
  ],
  // « 3 500 €, c'est combien de % de 40 000 ? »
  [
    new RegExp(
      `^${N}${E}? (?:c est |ca fait |ca represente |font )?(?:combien|quel(?:le)?) (?:de |en |d )?(?:%|pour ?cents?|pourcentage|part) (?:de |sur |d )${N}${E}?$|^${N}${E}? (?:sur|de) ${N}${E}? (?:c est |ca fait |ca represente )?(?:combien|quel(?:le)?) (?:de |en )?(?:%|pour ?cents?|pourcentage)$`,
    ),
    (m) => {
      const [part, tout] = [lire(m[1] ?? m[3]!), lire(m[2] ?? m[4]!)];
      if (tout.isZero()) return null;
      return {
        titre: "Pourcentage",
        texte: `${dit(part.div(tout).times(100), 1)} %.`,
        detail: [`${dit(part)} ÷ ${dit(tout)} × 100`],
      };
    },
  ],
  // « Je paie 3 500 € de loyer pour 40 000 € de ventes, c'est trop ? » : la part, puis le repère.
  [
    new RegExp(
      `^(?:je |on )?(?:paie |paye |depense |ai )?${N}${E}(?: de| d)? (matieres?|marchandises?|achats?|personnel|salaires?|loyer) (?:pour|sur|avec) ${N}${E}(?: ht)?(?: de (?:ventes?|ca|chiffre(?: d affaires)?))? (?:c est |est ce que c est |est ce )?(?:trop|normal|bien|bon|correct|cher|beaucoup)(?: cher| eleve)?$`,
    ),
    (m) => {
      const v = lire(m[3]!);
      if (v.isZero()) return null;
      const taux = dit(lire(m[1]!).div(v).times(100), 1);
      const quoi = /^(?:marchandise|achat)/.test(m[2]!) ? "marchandises" : m[2]!;
      const juge = jugerTaux(quoi, taux);
      return (
        juge && {
          ...juge,
          detail: [
            `${eur(lire(m[1]!))} ÷ ${eur(v)} = ${taux} %, à compter tous les deux hors taxes et sur la même durée`,
            ...juge.detail,
          ],
        }
      );
    },
  ],
  // « 300 € de matière pour 1 000 € de ventes, ça fait quel ratio »
  [
    new RegExp(
      `^${N}${E}(?: de)? (matieres?|marchandises?|achats?|personnel|salaires?|loyer|charges?)(?: premieres?)? (?:pour|sur) ${N}${E}(?: ht)?(?: de (?:ventes?|ca|chiffre))?(?: (?:ca |cela )?(?:fait|donne) (?:quel (?:ratio|pourcentage|taux)|combien(?: (?:de|en) (?:pour ?cents?|%|pourcentage))?))?$`,
    ),
    (m) => {
      const v = lire(m[3]!);
      if (v.isZero()) return null;
      return {
        titre: "Part des ventes",
        texte: `${dit(lire(m[1]!).div(v).times(100), 1)} % des ventes.`,
        detail: [`${eur(lire(m[1]!))} ÷ ${eur(v)}, à compter tous les deux hors taxes`],
      };
    },
  ],
  // « Le chiffre est passé de 8 000 à 9 200, ça fait combien en pourcentage »
  [
    new RegExp(
      `(?:^| )(?:passe\\w*|monte\\w*|descendu\\w*|baisse\\w*|augmente\\w*|entre) (?:de )?${N}${E}? (?:a|et) ${N}${E}? (?:(?:ca|cela) (?:fait|donne|represente) )?(?:combien|quel(?:le)?)(?: (?:en|de|d))?(?: (?:pour ?cents?|%|pourcentage|hausse|baisse|evolution))+$`,
    ),
    (m) => {
      const [avant, apres] = [lire(m[1]!), lire(m[2]!)];
      if (avant.isZero()) return null;
      const p = apres.minus(avant).div(avant).times(100);
      return {
        titre: "Évolution",
        texte: p.isZero() ? "Aucun changement." : `${p.gt(0) ? "Hausse" : "Baisse"} de ${dit(p.abs(), 1)} %.`,
        detail: [`(${dit(apres)} − ${dit(avant)}) ÷ ${dit(avant)}`],
      };
    },
  ],
  // « Combien d'heures entre 17h30 et 23h15 » ; après minuit, la fin est le lendemain.
  [
    /^(?:combien (?:d heures?|de temps)(?: (?:ca fait|il y a|font))? )?(?:entre|de) (\d{1,2}) ?h ?(\d{2})? (?:et|a|jusqu a) (\d{1,2}) ?h ?(\d{2})?(?: combien (?:d heures?|de temps)| (?:ca |cela )?(?:fait|donne) (?:combien(?: d heures?)?|quelle duree))?$/,
    (m) => {
      if (!/combien|duree/.test(m[0])) return null;
      const min = (h: string, mn?: string) =>
        lire(h)
          .times(60)
          .plus(lire(mn ?? "0"));
      const [debut, fin] = [min(m[1]!, m[2]), min(m[3]!, m[4])];
      if (debut.gt(1440) || fin.gt(1440) || lire(m[2] ?? "0").gt(59) || lire(m[4] ?? "0").gt(59)) return null;
      const lendemain = fin.lte(debut);
      return {
        titre: "Durée",
        texte: `${heures(
          fin
            .minus(debut)
            .plus(lendemain ? 1440 : 0)
            .div(60),
        )}${lendemain ? ", fin le lendemain" : ""}, pause comprise.`,
        detail: [],
      };
    },
  ],
  // « Une bouteille à 8 € vendue au verre, quel prix ? » : 75 cl, 6 verres de 12,5 cl, et le repère de coût matière.
  [
    new RegExp(
      `^(?:une |la |ma )?bouteille(?: de (?:vin|blanc|rouge|rose|champagne))? (?:(?:qui )?(?:coute|achetee?|payee?) )?(?:a )?${N}${E}(?: ht)? (?:(?:je la |on la )?(?:vends?|vendue?) )?au verre(?: (?:a )?(?:quel prix|combien)| je (?:la )?(?:vends|mets) (?:a )?combien| (?:ca fait )?combien (?:le|par) verre)?$`,
    ),
    (m) => {
      const verre = lire(m[1]!).div(6);
      if (verre.isZero()) return null;
      const ht = verre.div(BENCHMARKS.materialPct.div(100));
      return {
        titre: "Prix au verre",
        texte: `Un verre vous coûte ${eur(verre)}. Avec le repère courant de ${dit(BENCHMARKS.materialPct)} % de coût matière, il se vend ${eur(ht)} HT, soit ${eur(ht.times("1.2"))} TTC avec une TVA de 20 %.`,
        detail: [
          "Compté pour une bouteille de 75 cl et 6 verres de 12,5 cl.",
          "C'est un repère, pas un prix imposé : les restes de bouteille ouverte ne sont pas comptés.",
        ],
      };
    },
  ],
  // « Combien de verres dans une bouteille ? », « de verres de 12 cl dans une bouteille de 75 » : 75 cl et 12,5 cl sinon.
  [
    new RegExp(
      `^(?:je (?:sers|fais) |on (?:sert|fait) )?combien de verres(?: de (?:vin|blanc|rouge|rose|champagne))?(?: (?:de |a )?${N} ?(?:cl)?)? (?:dans|par|pour|avec|en) (?:une |1 )?bouteille(?: de (?:vin|blanc|rouge|rose|champagne))?(?: de ${N}(?: ?(?:cl))?)?(?: (?:a|de|avec des verres de) ${N} ?cl(?: (?:le|par) verre)?)?$`,
    ),
    (m) => {
      const verre = m[1] || m[3] ? lire(m[1] ?? m[3]!) : new D("12.5");
      const total = m[2] ? lire(m[2]) : new D(75);
      if (verre.isZero() || verre.gt(total)) return null;
      const n = total.div(verre).toDecimalPlaces(0, D.ROUND_DOWN);
      return {
        titre: "Verres par bouteille",
        texte: `${pluriel(n, "verre")} de ${dit(verre)} cl dans une bouteille de ${dit(total)} cl.`,
        detail: [`${dit(total)} cl ÷ ${dit(verre)} cl, il reste ${dit(total.minus(n.times(verre)))} cl`],
      };
    },
  ],
  // « Pourcentage de hausse entre 8 200 et 9 430 », « je suis passé de 1 200 € à 900 €, ça fait quelle baisse en % ? »
  [
    new RegExp(
      `^(?=.*(?<= |^)(?:%|pourcentage|pour ?cent|hausse|baisse|augmentation|diminution|evolution|progression|ecart|variation)(?= |$))(?!.*(?<= |^)(?:couverts?|clients?|plats?|menus?)(?= |$))(?:(?:quel|quelle|quels|est|le|la|l|un|une|en|de|d|combien|ca|cela|fait|represente|calcule|pourcentage|%|hausse|baisse|augmentation|diminution|evolution|progression|ecart|variation|si|je|on|suis|passe|passer|ventes?|chiffre|mon|mes|prix|loyer) )*?(?:de |d |entre )${N}${E}? (?:a|et|vers) ${N}${E}?(?: (?:quel|quelle|est|le|la|l|un|une|en|de|d|combien|ca|cela|fait|represente|pourcentage|%|hausse|baisse|augmentation|diminution|evolution|progression|ecart|variation))*$`,
    ),
    (m) => {
      const [a, b] = [lire(m[1]!), lire(m[2]!)];
      // « Entre 2025 et 2026 » : deux années, et non deux montants.
      const annee = (x: D) => x.gte(2000) && x.lte(2100) && x.isInteger();
      if (a.isZero() || (!m[0].includes("€") && annee(a) && annee(b))) return null;
      const taux = b.minus(a).div(a).times(100);
      return {
        titre: "Évolution en pourcentage",
        texte: taux.isZero()
          ? "Aucune différence."
          : `${taux.gt(0) ? "Hausse" : "Baisse"} de ${dit(taux.abs(), 1)} %, soit ${dit(b.minus(a).abs())} ${taux.gt(0) ? "de plus" : "de moins"}.`,
        detail: [`(${dit(b)} − ${dit(a)}) ÷ ${dit(a)}`],
      };
    },
  ],
  // « Mon menu de 24 à 26 € sur 300 couverts, je gagne combien ? »
  [
    new RegExp(
      `^(?:si )?(?:(?:je |on )(?:passe|monte|augmente|baisse|mets) )?(?:mon |ma |le |la |un |une )?(?:(?:prix|menu|formule|plat|ticket)(?: (?:du|de la|moyen|midi|soir))* )*(?:passe )?de ${N}${E}? a ${N}${E} (?:sur|avec|pour) ${N} (?:couverts?|clients?|ventes|menus?|plats?|formules?|personnes?)(?: (?:je gagne|ca rapporte|ca fait|ca donne|combien|en plus|de plus|par mois|par jour|par semaine))*$`,
    ),
    (m) => {
      const ecart = lire(m[2]!).minus(lire(m[1]!));
      if (ecart.isZero()) return null;
      return {
        titre: "Changer un prix",
        texte: `${eur(ecart.abs().times(lire(m[3]!)))} de ventes ${ecart.gt(0) ? "en plus" : "en moins"}, si vous vendez toujours autant.`,
        detail: [`${eur(ecart.abs())} × ${dit(lire(m[3]!))}. Un prix de carte est TTC : la TVA est comprise.`],
      };
    },
  ],
  // « 12 bouteilles à 8 € moins 5 % »
  [
    new RegExp(
      `${DEBUT}${N} ([a-z]{3,}) a ${N}${E}(?: l unite| piece| chacune?)?(?: (?:avec|moins|a moins))? ${N} ?%(?: de (?:remise|reduction|rabais))?${FIN}`,
    ),
    (m) => {
      const brut = lire(m[1]!).times(lire(m[3]!)),
        remise = brut.times(lire(m[4]!)).div(100);
      return {
        titre: "Total avec remise",
        texte: `${eur(brut.minus(remise))}, au lieu de ${eur(brut)}.`,
        detail: [`${dit(lire(m[1]!))} × ${eur(lire(m[3]!))}, moins ${dit(lire(m[4]!))} % (${eur(remise)})`],
      };
    },
  ],
  // « 3 kg de bœuf à 24 € le kilo pour 15 portions, combien la portion ? »
  [
    new RegExp(
      `^(?:avec |si j ai )?${N} ?(?:kg|kilos?|litres?|l)(?: (?:de |d )[a-z]+(?: [a-z]+)?)? a ${N}${E}(?: (?:le |du |par |au )?(?:kg|kilo|litre|l))? (?:pour|je fais|on fait|ca fait|donnent|font) ${N} (?:portions?|assiettes?|parts?|personnes?|couverts?)(?: (?:combien|coute|ca|la|une|par|cout|de|portion|assiette|part|personne|quel|est|le))*$`,
    ),
    (m) => {
      const [total, n] = [lire(m[1]!).times(lire(m[2]!)), lire(m[3]!)];
      if (n.isZero()) return null;
      return {
        titre: "Coût d'une portion",
        texte: `${eur(total.div(n))} la portion.`,
        detail: [`${eur(total)} en tout ÷ ${dit(n)} portions, sans compter les pertes`],
      };
    },
  ],
  // « Une bouteille de 75 cl fait combien de verres de 12 cl »
  [
    new RegExp(
      `^(?:avec )?(?:combien de verres (?:de |a )${N} ?cl (?:dans|avec|pour) )?(?:une |la )?(?:bouteille|bib|fut|litron|magnum)(?: de)? ${N} ?(cl|l|litres?)(?: a ${N}${E})?(?: (?:ca )?(?:fait|donne|contient) combien de verres (?:de |a )${N} ?cl)?$`,
    ),
    (m) => {
      const verre = m[1] ?? m[5];
      if (!verre || lire(verre).isZero()) return null;
      const total = lire(m[2]!).times(m[3] === "cl" ? 1 : 100);
      const n = total.div(lire(verre)).toDecimalPlaces(0, D.ROUND_DOWN);
      if (n.isZero()) return null;
      return {
        titre: "Verres par bouteille",
        texte: `${pluriel(n, "verre")} de ${dit(lire(verre))} cl${m[4] ? `, soit ${eur(lire(m[4]).div(n))} de coût par verre` : ""}.`,
        detail: [`${dit(total)} cl ÷ ${dit(lire(verre))} cl, il reste ${dit(total.minus(n.times(lire(verre))))} cl`],
      };
    },
  ],
  // « Combien de mois pour rembourser un four à 6 000 euros si je gagne 500 par mois ? »
  [
    new RegExp(
      `^(?:en )?combien de (?:mois|temps) (?:il (?:me )?faut )?(?:pour|avant de) (?:rembourser|rentabiliser|amortir|recuperer|payer) (?:un |une |mon |ma |le |la |l )?(?:\\w+ ){0,3}?(?:a |de )?${N}${E} (?:si |avec |en )(?:(?:je |on |il |elle |ca |j |me |m )*(?:gagne|economise|rapporte|mets?|rembourse|fait gagner|fait economiser|gagnant|economisant) )?${N}${E}? (?:par|de plus par|chaque) mois$`,
    ),
    (m) => {
      const prix = lire(m[1]!);
      const gain = lire(m[2]!);
      if (gain.isZero()) return null;
      const n = prix.div(gain).toDecimalPlaces(0, D.ROUND_UP);
      return {
        titre: "Récupérer un investissement",
        texte: `Il faut ${n.toString()} mois : ${eur(prix)} ÷ ${eur(gain)} par mois.`,
        detail: ["Le gain se compte une fois les coûts retirés, avant impôt."],
      };
    },
  ],
  // « Combien de TVA sur 3 500 € de ventes TTC à 10 % », « 150 € TTC à 20 %, ça fait combien de TVA » (C19-349).
  [
    new RegExp(
      `^(?:(?:combien de |quelle est la |calcule la |montant de la |la )?tva (?:sur|dans|pour|de) )${N}${E}(?: de \\w+)? (ht|ttc)(?: a)? ${N}(?: ?(?:%|pour ?cent))?$`,
    ),
    montantDeTva,
  ],
  [
    new RegExp(
      `^${N}${E} (ht|ttc)(?: a)? ${N} ?%(?: de tva)? (?:(?:ca |cela )?(?:fait|donne|represente) )?(?:combien de|quelle|quel montant de) tva$`,
    ),
    montantDeTva,
  ],
  // « HT de 22 € à 10 % », « 22 € TTC à 10 % en HT » : le taux dit suffit.
  [
    new RegExp(
      `^(?:(?:quel est )?(?:le )?(?:prix |montant )?(?:ht|hors taxes?) (?:de|pour) ${N}${E}(?: ttc)?(?: a)? ${N} ?%|${N}${E} ttc a ${N} ?% (?:en |ca fait combien en |combien en )?(?:ht|hors taxes?))$`,
    ),
    (m) => {
      const ttc = lire((m[1] ?? m[3])!);
      const taux = lire((m[2] ?? m[4])!);
      const ht = ttc.div(taux.div(100).plus(1));
      return {
        titre: "Du TTC au HT",
        texte: `${eur(ttc)} TTC font ${eur(ht)} HT avec une TVA de ${dit(taux)} %.`,
        detail: [`TVA : ${eur(ttc.minus(ht))}`],
      };
    },
  ],
  // « 5 % de remise sur une note de 240 € »
  [
    new RegExp(
      `^${N} ?% de (?:remise|reduction|rabais) (?:sur|pour) (?:une |un |la )?(?:\\w+ (?:de |a ))?${N}${E}?${FIN}`,
    ),
    (m) => {
      const r = lire(m[2]!).times(lire(m[1]!)).div(100);
      return {
        titre: "Remise",
        texte: `Il reste ${eur(lire(m[2]!).minus(r))} à payer : la remise est de ${eur(r)}.`,
        detail: [],
      };
    },
  ],
  // « Prix HT d'un menu à 25 € » : un prix de carte est TTC.
  [
    new RegExp(
      `^(?:quel est )?(?:le )?prix ht (?:d un |d une |du |de la |pour un |pour une )(?:\\w+ ){1,2}(?:a |vendue? )+${N}${E}(?: ttc)?$`,
    ),
    (m) => ({
      titre: "Du TTC au HT",
      texte: `${eur(lire(m[1]!).div("1.1"))} HT avec une TVA de 10 %, ou ${eur(lire(m[1]!).div("1.2"))} HT pour de l'alcool (20 %).`,
      detail: ["Un prix de carte est lu TTC."],
    }),
  ],
  // Tour 87. « Je fais un menu à 25 euros, je gagne combien ? » : sans le coût, on ne connaît que le prix hors taxe.
  [
    new RegExp(
      `^(?:si )?(?:(?:je |on )(?:fais|fait|vends|vend|propose|mets|met|sers|sert) )?(?:un |une |le |la |mon |ma )?((?:menu|formule|plat|dessert|entree|burger|pizza|brunch)(?: (?:du (?:midi|jour|soir)|enfant|complet))?) (?:a |vendue? (?:a )?)${N}${E}(?: ttc)?(?: (?:je gagne combien|je me fais combien|ca me rapporte combien|ca rapporte combien|il me reste combien|combien je gagne|quelle marge|quelle est ma marge|c est rentable))+$`,
    ),
    (m) => {
      const ht = lire(m[2]!).div("1.1");
      return {
        titre: "Ce que laisse un prix de vente",
        texte: `${eur(lire(m[2]!))} TTC font ${eur(ht)} HT. Il me manque le coût des produits pour dire ce que vous gagnez. S'ils coûtent 30 % du prix HT, soit ${eur(ht.times(30).div(100))}, il reste ${eur(ht.times(70).div(100))} pour payer l'équipe, le loyer et le reste.`,
        detail: [
          "TVA de 10 % comptée. L'alcool est à 20 %.",
          `Pour votre vrai coût, demandez « Un ${m[1]} à ${m[2]} euros avec un coût de 8 euros ».`,
        ],
      };
    },
  ],
  // « J'ai 3 poulets à 12 €, ça fait combien ? » : une quantité et un prix, rien d'autre.
  [
    new RegExp(
      `^(?:j ai |pour |si j achete |j achete |on prend )?(\\d{1,5}) (?:[a-z]+ ){1,3}(?:a|de) ${N}${E}(?: (?:piece|chacune?|l unite|l un|l une|ht|ttc))?(?: (?:ca|cela|fait|coute|donne|combien|en tout|au total))+$`,
    ),
    (m) => ({
      titre: "Total",
      texte: `${eur(lire(m[1]!).times(lire(m[2]!)))} en tout.`,
      detail: [`${m[1]} × ${eur(lire(m[2]!))}`],
    }),
  ],
  // « 12 000 € par semaine avec 30 % de matière, il me reste combien ? » : tout est dans la question.
  [
    new RegExp(
      `^(?:avec |sur |j ai |je fais |on fait |si je fais |pour )?${N}(?:${E}|(?= (?:(?:de |d |en )?(?:ca|chiffre|ventes?|recettes?)|par (?:jour|semaine|mois|an)) ))(?: (?:de |d |en )?(?:ca|chiffre(?: d affaires?)?|ventes?|recettes?))?(?: (ht|ttc))?(?: par (?:jour|semaine|mois|an))?(?: (?:avec|et|dont|a|moins))? ${N} ?% (?:de |en )?${POSTE}(?:(?: et| plus| avec)? ${N} ?% (?:de |en )?${POSTE})?(?: (?:ca|cela|il|me|m|nous|je|on|reste\\w*|garde\\w*|fait|font|donne|represente|combien|quoi|en))*$`,
    ),
    (m) => {
      const ca = lire(m[1]!);
      const postes = [[m[3]!, m[4]!], ...(m[5] ? [[m[5], m[6]!]] : [])].map(([taux, nom]) => ({
        nom: NOM_POSTE(nom!),
        taux: lire(taux!),
        montant: ca.times(lire(taux!)).div(100),
      }));
      const reste = postes.reduce((r, p) => r.minus(p.montant), ca);
      if (reste.isNegative()) return null;
      return {
        titre: "Ce qu'il reste",
        texte: `${postes.map((p) => `${eur(p.montant)} de ${p.nom}`).join(" et ")} : il reste ${eur(reste)} sur ${eur(ca)}.`,
        detail: [
          ...postes.map((p) => `${eur(ca)} × ${dit(p.taux)} % = ${eur(p.montant)}`),
          ...(m[2] === "ttc" ? ["Ces taux se comparent au CA HT : retirez d'abord la TVA."] : []),
          "Les autres charges (loyer, énergie, impôts) restent à payer.",
        ],
      };
    },
  ],
  // « Mon loyer est de 4 000 €, il me faut quel chiffre ? » : le repère courant, de 6 % à 10 % des ventes HT.
  [
    new RegExp(
      `^(?:(?:mon |un |le |avec un |pour un )?loyer (?:est )?(?:de |a )?${N}${E}(?: par mois| mensuels?)?(?: ht)?(?: (?:il )?(?:me |nous )?faut)? (?:quel|combien de) (?:chiffre(?: d affaires)?|ca|ventes)(?: (?:il )?(?:me |nous )?faut| faire| par mois)*|(?:quel|combien de) (?:chiffre(?: d affaires)?|ca|ventes)(?: (?:il |me |nous |faut |faire )*)? ?pour (?:payer )?un loyer (?:de |a )${N}${E}(?: par mois)?)$`,
    ),
    (m) => {
      const loyer = lire((m[1] ?? m[2])!);
      if (loyer.isZero()) return null;
      const [bas, haut] = [loyer.times(100).div(10), loyer.times(100).div(6)];
      return {
        titre: "Le chiffre pour ce loyer",
        texte: `Au moins ${eur(bas)} HT de ventes par mois. Le loyer pèse souvent de 6 % à 10 % du CA HT : à 10 %, il faut ${eur(bas)} ; à 6 %, plus confortable, ${eur(haut)}.`,
        detail: [
          `${eur(loyer)} ÷ 10 % = ${eur(bas)}`,
          "C'est un repère courant, pas une règle : les salaires et les marchandises comptent plus que le loyer.",
        ],
      };
    },
  ],
  // « Je fais 50 000 € par mois, je peux payer combien de salariés ? » : le budget de l'équipe, au repère.
  [
    new RegExp(
      `^(?:je |on |si je |si on )(?:fais|fait) ${N}${E}(?: de (?:ca|chiffre|ventes))?(?: ht)?(?: par mois)? (?:je |on )(?:peux|peut) (?:payer|avoir|embaucher|prendre) combien de (?:${QUI}|gens|monde)$`,
    ),
    (m) => {
      const ca = lire(m[1]!);
      const budget = ca.times(BENCHMARKS.laborPct).div(100);
      return {
        titre: "Le budget de l'équipe",
        texte: `Environ ${eur(budget)} par mois pour toute l'équipe, cotisations comprises. Divisez par le coût complet d'un salarié, brut plus cotisations : demandez-moi « Combien coûte un salarié au SMIC ? ».`,
        detail: [
          `${eur(ca)} × ${dit(BENCHMARKS.laborPct)} % = ${eur(budget)}`,
          `${dit(BENCHMARKS.laborPct)} % des ventes HT est un repère courant, pas une règle.`,
        ],
      };
    },
  ],
  // « J'ai 15 % de réduction sur 480 €, ça fait combien ? »
  [
    new RegExp(
      `^(?:avec |j ai |on a |on me fait |il me fait )?(?:une? )?(?:(?:remise|reduction|ristourne|rabais) de )?${N} ?%(?: de (?:remise|reduction|ristourne|rabais|moins))? (?:sur|de) (?:une? \\w+ (?:de|a) )?${N}${E}(?: (ht|ttc))?(?: (?:ca|cela|je|on|fait|donne|combien|paie|paye|il|reste|prix|final|a|payer))*$`,
    ),
    (m) => {
      if (!/(?<= |^)(?:remise|reduction|ristourne|rabais|de moins)(?= |$)/.test(m.input)) return null;
      const [taux, prix] = [lire(m[1]!), lire(m[2]!)];
      const remise = prix.times(taux).div(100);
      return taux.gt(100)
        ? null
        : {
            titre: "Prix après remise",
            texte: `${eur(prix.minus(remise))}${m[3] ? ` ${m[3].toUpperCase()}` : ""} à payer, soit ${eur(remise)} de moins.`,
            detail: [`${eur(prix)} × ${dit(taux)} % = ${eur(remise)}`],
          };
    },
  ],
  // « Il faut vendre combien de plus pour payer 200 € ? » : le montant, une fois les marchandises payées.
  [
    new RegExp(
      `^(?:il (?:me )?faut |je dois )?(?:vendre )?combien (?:de |d )?(?:ventes |ca |chiffre )?(?:vendre )?(?:en |de )?plus pour (?:payer|couvrir|compenser|rembourser) (?:un |une |le |la |les |mon |ma )?(?:[a-z]+ (?:de |a ))?${N}${E}(?: (?:par mois|de plus|en plus|de loyer|de charges))*$`,
    ),
    (m) => {
      const montant = lire(m[1]!);
      const garde = new D(100).minus(BENCHMARKS.materialPct);
      const ventes = montant.times(100).div(garde);
      return {
        titre: "Ventes à faire en plus",
        texte: `Environ ${eur(ventes)} HT de ventes en plus pour couvrir ${eur(montant)}, si les marchandises coûtent ${dit(BENCHMARKS.materialPct)} % de vos ventes et que l'équipe reste la même.`,
        detail: [
          `${eur(montant)} ÷ ${dit(garde)} %`,
          `${dit(BENCHMARKS.materialPct)} % est le repère courant. Pour votre propre taux, demandez « Quel est mon coût matière ? ».`,
        ],
      };
    },
  ],
  // « Mes achats augmentent de 8 %, je monte mes prix de combien ? » : la part des marchandises seulement.
  [
    new RegExp(
      `^(?:si )?(?:mes achats|mes fournisseurs|les marchandises|mes marchandises) (?:augmentent|montent|ont augmente|prennent) (?:de )?${N} ?%(?: (?:je|on|faut il))?(?: (?:dois|doit))? (?:monte|monter|augmente|augmenter) (?:mes |les )prix de combien$`,
    ),
    (m) => {
      const hausse = lire(m[1]!);
      if (hausse.gt(100)) return null;
      const prix = hausse.times(BENCHMARKS.materialPct).div(100);
      const exemple = new D(18).times(prix).div(100);
      return {
        titre: "Hausse de carte pour compenser",
        texte: `Environ ${dit(prix, 1)} % sur les plats concernés, pour garder le même bénéfice en euros. Sur un plat à 18 €, cela fait ${eur(exemple)}.`,
        detail: [
          `${dit(hausse)} % × ${dit(BENCHMARKS.materialPct)} % de marchandises dans le prix = ${dit(prix, 1)} %`,
          "Avant de monter les prix, demandez un devis à un autre fournisseur et revoyez les portions.",
        ],
      };
    },
  ],
];

/** Un calcul dont la question donne tous les nombres ; `null` : la question demande autre chose. */
export function calculette(texte: string): Calcul | null {
  const q = enChiffres(texte.replace(/\s+/g, " ").trim())
    // « 5 kilos à 180 g, ça fait combien de portions ? » : le même calcul, dit dans l'autre sens.
    .replace(
      /^(?:avec |j ai )?(\d+(?:,\d+)? ?(?:kg|kilos?)(?: (?:de |d )[a-z]+)?) (?:a|de|en portions de) (\d+ ?g(?:rammes?)?)(?: (?:ca fait|ca donne|font|donnent|je fais|on fait))? combien (?:de )?(?:portions?|parts?|assiettes?)$/,
      "combien de portions dans $1 a $2",
    )
    // « Combien de portions de 180 g dans 5 kilos ? »
    .replace(
      /^(combien (?:de |d )(?:portions?|parts?|assiettes?|steaks?|paves?)(?: de [a-z]+)?) de (\d+(?:,\d+)? ?g(?:rammes?)?) ((?:dans|avec|pour|sur) \d+(?:,\d+)? ?(?:kg|kilos?|g|grammes?)(?: (?:de |d )[a-z]+)?)((?: (?:avec|et) \d{1,2} ?(?:%|pour ?cent) (?:de |d )?(?:pertes?|dechets?|parage|epluchage))?)$/,
      "$1 $3 a $2$4",
    );
  for (const [re, faire] of REGLES) {
    const m = re.exec(q);
    const c = m && faire(m);
    if (c) return c;
  }
  return coutHeures(q);
}
