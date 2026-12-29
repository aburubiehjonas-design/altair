/** Réponses d'IA.LTAIR sur un service, certains jours seulement (« le vendredi soir en novembre »). Lecture seule. */
import { D, Money, formatEUR, toDecimal, type Period } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { lirePeriode, nbJours, periodeTexte, rangJour, type PeriodeLue } from "@/lib/ialtair/periode";
import { minuscule, type Bloc } from "@/lib/ialtair/reponse";
import {
  ditDuService,
  type JoursDuProduit,
  type NomDuService,
  type ServicesDesJours,
} from "@/lib/ialtair/services-des-jours";
import { correspond } from "@/lib/ialtair/precision";
import { majuscule, normaliser } from "@/lib/ialtair/texte";
import { salesGroupedByDay, salesProductsByService } from "@/lib/services/finance/sales";
import { listServicePeriods } from "@/lib/services/finance/sales-settings";
import { blocChiffres, periodeDe, references, type Demande } from "@/lib/services/steering/ialtair-commun";
import {
  DU_SERVICE,
  SOURCE_VENTES,
  lecteurDeService,
  lienVentes,
  lireServices,
} from "@/lib/services/steering/ialtair-seuils";

const enListe = (xs: string[]) => new Intl.ListFormat("fr", { type: "conjunction" }).format(xs);
const MANQUE = "Donnée manquante";
const entier = (x: D) => x.toDecimalPlaces(0, D.ROUND_HALF_UP).toString();
const pct = (x: D) => `${x.toDecimalPlaces(1, D.ROUND_HALF_UP).toString().replace(".", ",")} %`;
const EVOLUTION = /(?<= |^)(?:baiss\w*|hausse|monte\w*|augment\w*|evolu\w*|progress\w*|recul\w*|chut\w*)(?= |$)/;

/** Ce que fait un service, en moyenne, les jours où il a vendu. */
async function mesurer(d: Demande, p: PeriodeLue, service: NomDuService, jours: ServicesDesJours["jours"][number]) {
  const lus = await lireServices(d, p, service, jours.rangs);
  const xs = lus.filter((x) => !x.ht.isZero());
  const n = xs.length;
  const ht = Money.sum(xs.map((x) => x.ht));
  const couverts = xs.some((x) => x.sansCouverts) ? null : xs.reduce((s, x) => s + x.couverts, 0);
  const assis = xs.reduce((s, x) => s + x.assis, 0);
  const ttc = Money.sum(xs.map((x) => x.ttcAssis));
  const flou = Money.sum(lus.map((x) => x.flou));
  return {
    dit: ditDuService(jours.dit, service),
    jours: jours.dit,
    n,
    ht,
    couverts,
    ca: n ? ht.div(n).round() : null,
    parService: n && couverts !== null ? toDecimal(String(couverts)).div(n) : null,
    ticket: n && assis ? ttc.div(assis).round() : null,
    flou: flou.isZero() || !lus.length ? null : flou.div(lus.length).round(),
  };
}
type Mesure = Awaited<ReturnType<typeof mesurer>>;

/** Plusieurs services : le plus fort (ou le plus calme, quand c'est la question) face à l'autre bout, ou ce qui manque. */
function classerLesServices({
  d,
  lues,
  connus,
  complet,
  flous,
  auMoins,
  valeurDe,
  dire,
}: {
  d: Demande;
  lues: Mesure[];
  connus: (Mesure & { x: D })[];
  complet: boolean;
  flous: boolean;
  auMoins: string;
  valeurDe: (m: Mesure) => D | null;
  dire: (x: D) => string;
}): string {
  const haut = connus[0],
    bas = connus.at(-1);
  const duMoins = /(?<= |^)(?:moins|pire|calmes?|faibles?|creux|vides?)(?= |$)/.test(d.texte);
  const ecart = haut && bas && !bas.x.isZero() ? haut.x.minus(bas.x).div(bas.x).times(100) : null;
  return complet && haut && bas && haut !== bas && duMoins && lues.length > 2
    ? `${flous ? `Sur les seules ventes rangées par service, ${bas.dit}` : majuscule(bas.dit)} fait le moins : ${dire(bas.x)} en moyenne, contre ${dire(haut.x)} ${haut.dit}, le plus fort.`
    : complet && haut && bas && haut !== bas
      ? `${flous ? `Sur les seules ventes rangées par service, ${haut.dit}` : majuscule(haut.dit)} fait ${lues.length > 2 ? "le plus" : "plus"} : ${dire(haut.x)} en moyenne, contre ${dire(bas.x)} ${bas.dit}${ecart ? `, soit +${pct(ecart)}` : ""}.`
      : lues.every((m) => !m.n)
        ? `Aucune vente n'est rangée ${lues.map((m) => m.dit).join(" ni ")} : ce service n'a pas vendu, ou votre caisse ne donne ni le service ni l'heure.`
        : haut
          ? `${connus.map((m) => `${majuscule(m.dit)} : ${auMoins}${dire(m.x)} en moyenne`).join(". ")}. Je n'ai pas de chiffre pour ${lues
              .filter((m) => valeurDe(m) === null)
              .map((m) => m.dit)
              .join(" ni ")} : aucune vente n'y est rangée, ou il manque les couverts.`
          : "Je ne peux pas le calculer : votre caisse ne donne pas les couverts de ce service.";
}

const DU_MONDE = /(?<= |^)(?:monde|clients?|couverts?|personnes)(?= |$)/;
export async function ventesDesServices(d: Demande, q: ServicesDesJours, id: "ca" | "couverts"): Promise<Bloc> {
  const sujet = DU_MONDE.test(d.texte) ? "couverts" : id;
  const ecrite = d.periode && nbJours(d.periode.entiere) > 7 ? periodeDe(d, sujet) : lirePeriode(q.reste, d.today);
  const dite = ecrite && nbJours(ecrite.entiere) > 7 ? ecrite : null;
  const p = dite ?? lirePeriode("8 dernieres semaines", d.today)!;
  const mesures = (periode: Period) =>
    Promise.all(q.jours.flatMap((j) => q.services.map((s) => mesurer(d, { ...p, period: periode }, s, j))));
  const lues = await mesures(p.period);
  const duTicket = sujet === "couverts" && /(?<= |^)(?:tickets?|paniers?|depens\w*)(?= |$)/.test(d.texte);
  const valeurDe = (m: Mesure): D | null =>
    sujet === "ca" ? (m.ca?.amount ?? null) : duTicket ? (m.ticket?.amount ?? null) : m.parService;
  const dire = (x: D) =>
    sujet === "ca"
      ? `${formatEUR(Money.of(x.toFixed(2)))} HT`
      : duTicket
        ? `${formatEUR(Money.of(x.toFixed(2)))} TTC par couvert`
        : `${entier(x)} couverts`;
  const connus = lues
    .flatMap((m) => {
      const x = valeurDe(m);
      return x ? [{ ...m, x }] : [];
    })
    .sort((a, b) => b.x.comparedTo(a.x));
  // Sept jours comparés : un jour sans aucune vente de ce service est fermé, il ne se classe pas.
  const semaine = lues.length === 7;
  const complet = connus.length === (semaine ? lues.filter((m) => m.n) : lues).length;
  const flous = lues.some((m) => m.flou);
  // Un ticket est un rapport : des ventes non rangées ne le rendent pas « au moins » aussi grand.
  const auMoins = flous && !duTicket ? "au moins " : "";
  const seul = lues.length === 1 ? connus[0] : undefined;
  let evolue = "";
  if (seul && (d.contre || EVOLUTION.test(d.texte))) {
    const ref = references(d, p);
    const avant = valeurDe((await mesures(ref.avant))[0]!);
    if (avant && !avant.isZero()) {
      const e = seul.x.minus(avant).div(avant).times(100);
      evolue = e.abs().lessThan("0.05")
        ? ` C'est stable par rapport à avant (${periodeTexte(ref.avant)}).`
        : ` ${flous ? "Sur ces seules ventes, c'est" : "C'est"} ${pct(e.abs())} de ${e.isNegative() ? "moins" : "plus"} qu'avant (${dire(avant)}, ${periodeTexte(ref.avant)}).`;
    } else evolue = ` Je n'ai pas de quoi comparer avec avant (${periodeTexte(ref.avant)}).`;
  }
  const total = seul && sujet === "ca" ? ` En tout : ${formatEUR(seul.ht)} HT.` : "";
  const texte = seul
    ? `${majuscule(`${auMoins}${dire(seul.x)}`)} en moyenne ${seul.dit}, sur ${pluriel(seul.n, "jour")} de vente.${total}${evolue}`
    : classerLesServices({ d, lues, connus, complet, flous, auMoins, valeurDe, dire });
  const repond = connus.length > 0;
  return blocChiffres(sujet, d, p, {
    titre: semaine
      ? `${majuscule(ditDuService("tous les jours", q.services[0]!))}, jour par jour`
      : majuscule(lues.map((m, i) => (i ? minuscule(m.dit) : m.dit)).join(", ")),
    texte,
    chiffres: [],
    certitude: !repond ? "absente" : flous || !complet || lues.some((m) => m.n < 3) ? "partielle" : "sure",
    sources: SOURCE_VENTES,
    points: semaine
      ? flous
        ? ["Une partie des ventes n'a ni service ni heure dans la caisse : ces moyennes sont des minimums."]
        : []
      : [
          ...new Set(
            lues.flatMap((m) =>
              m.flou
                ? [
                    `${majuscule(m.jours)} : ${formatEUR(m.flou)} HT par jour en plus, sans service ni heure dans la caisse.`,
                  ]
                : [],
            ),
          ),
        ],
    tableau: {
      colonnes: ["Service", "Jours", "CA HT moyen", "Couverts en moyenne", "Ticket TTC"],
      nombres: [1, 2, 3, 4],
      lignes: lues.map((m) => [
        majuscule(m.dit),
        String(m.n),
        m.ca ? formatEUR(m.ca) : MANQUE,
        m.parService ? entier(m.parService) : MANQUE,
        m.ticket ? formatEUR(m.ticket) : MANQUE,
      ]),
    },
    aSavoir: [
      ...(dite ? [] : ["Calculé sur les 8 dernières semaines entières."]),
      ...(/(?<= |^)(?:ferm|ouvr)/.test(d.texte)
        ? [
            "Ce sont les ventes, pas le bénéfice. Fermer un service enlève ses achats et ses heures, mais pas le loyer ni les charges fixes.",
          ]
        : []),
      "Les jours sans vente de ce service ne comptent pas dans la moyenne.",
    ],
    liens: lienVentes(d, p),
  });
}

/**
 * « Mes ventes de vin le vendredi soir en novembre », « combien de cafés en semaine » : ce produit, ces jours-là. `null` : la
 * caisse ne permet pas de le séparer, l'appelant donne la réponse d'ensemble et le dit.
 */
export async function produitCesJours(d: Demande, mot: string, q: JoursDuProduit): Promise<Bloc | null> {
  return (await lireProduit(d, mot, q))?.bloc ?? null;
}

/** « Plus de cafés le midi ou le soir ? » : chaque cas compté pareil, le plus fort d'abord. */
export async function produitCompare(d: Demande, mot: string, cas: readonly JoursDuProduit[]): Promise<Bloc | null> {
  const lus = await Promise.all(cas.map((q) => lireProduit(d, mot, q)));
  const vus = lus.flatMap((x) => (x ? [x] : []));
  if (!vus.length) return null;
  const manque = cas.filter((_, i) => !lus[i]).map(ditDuCas);
  const enNombre = vus.every((x) => x.parJour !== null);
  const valeur = (x: (typeof vus)[number]) => (enNombre ? x.parJour! : toDecimal(x.htParJour.amount));
  const rangs = [...vus].sort((a, b) => valeur(b).comparedTo(valeur(a)));
  const dit = (x: (typeof vus)[number]) => (enNombre ? unChiffre(x.parJour!) : `${formatEUR(x.htParJour)} HT`);
  const [un, deux] = [rangs[0]!, rangs[1]];
  const egal = deux && dit(un) === dit(deux);
  return {
    ...un.bloc,
    titre: `Ventes : ${mot}, ${enListe(cas.map(ditDuCas))}`,
    texte: !deux
      ? `${majuscule(un.quand)} : ${dit(un)} par jour en moyenne.`
      : egal
        ? `Autant ${enListe(rangs.map((x) => x.quand))} : ${dit(un)} par jour en moyenne.`
        : `Le plus, c'est ${un.quand} : ${dit(un)} par jour en moyenne, contre ${rangs
            .slice(1)
            .map((x) => `${dit(x)} ${x.quand}`)
            .join(" et ")}.`,
    points: [
      ...manque.map((x) => `${majuscule(x)} : aucune vente de ce produit trouvée sur la période.`),
      ...(un.bloc.points ?? []),
    ],
    tableau: {
      colonnes: ["Quand", "Par jour", "En tout", "CA HT"],
      nombres: [1, 2, 3],
      lignes: vus.map((x) => [
        majuscule(x.quand),
        x.parJour ? unChiffre(x.parJour) : MANQUE,
        x.n ? unChiffre(x.n) : MANQUE,
        formatEUR(x.ht),
      ]),
    },
    certitude: !manque.length && vus.every((x) => x.bloc.certitude === "sure") ? "sure" : "partielle",
  };
}

const unChiffre = (x: D) => x.toDecimalPlaces(1, D.ROUND_HALF_UP).toString().replace(".", ",");
const ditDuCas = (q: JoursDuProduit): string =>
  !q.jours ? `le ${q.service}` : q.service ? ditDuService(q.jours.dit, q.service) : q.jours.dit;

async function lireProduit(d: Demande, mot: string, q: JoursDuProduit) {
  // « Combien de vins hier soir ? » : ce soir-là seulement.
  const unJour = !!d.periode && !q.jours && nbJours(d.periode.entiere) === 1;
  const dite = d.periode && (unJour || nbJours(d.periode.entiere) > 7) ? periodeDe(d, "ca") : null;
  const p = dite ?? lirePeriode("8 dernieres semaines", d.today)!;
  const garde = (rang: number) => !q.jours || q.jours.rangs.includes(rang);
  const toutes = await salesGroupedByDay(d.ctx, d.ids, p.period);
  const parJour = toutes.filter((x) => garde(rangJour(x.jour)));
  const ouverts = new Set(parJour.map((x) => x.jour)).size;
  const duProduit = (nom: string | null, groupe: string | null) => correspond(nom, mot) || correspond(groupe, mot);
  const noms = new Set(parJour.flatMap((x) => (x.nom && duProduit(x.nom, x.groupe) ? [x.nom] : [])));
  let lignes: { quantity: string | null; amountHt: string }[] = parJour.filter((x) => duProduit(x.nom, x.groupe));
  let flou = Money.zero();
  if (q.service) {
    const service = q.service;
    const [produits, horaires] = await Promise.all([
      salesProductsByService(d.ctx, d.ids, p.period),
      listServicePeriods(d.ctx, d.ids),
    ]);
    const nomDuService = lecteurDeService(horaires);
    const lues = produits
      .filter((x) => garde(x.isoDay - 1) && x.product !== null && noms.has(x.product))
      .map((x) => ({ ...x, nom: nomDuService(x) }));
    lignes = lues.filter((x) => x.nom !== null && DU_SERVICE[service].test(normaliser(x.nom)));
    flou = Money.sum(lues.filter((x) => x.nom === null).map((x) => Money.of(x.amountHt)));
  }
  // « Combien de cafés le dimanche ? » : vendus les autres jours, jamais celui-là. C'est un zéro, et non un nom inconnu.
  const jamais = !!q.jours && !q.service && !lignes.length && toutes.some((x) => duProduit(x.nom, x.groupe));
  if (!jamais && (!lignes.length || !ouverts)) return null;
  const sansNom = Money.sum(
    parJour.filter((x) => !x.nom && !duProduit(x.nom, x.groupe)).map((x) => Money.of(x.amountHt)),
  );
  const n = lignes.every((x) => x.quantity !== null)
    ? lignes.reduce((s, x) => s.plus(toDecimal(x.quantity!)), toDecimal("0"))
    : null;
  const ht = Money.sum(lignes.map((x) => Money.of(x.amountHt)));
  // « Café (182), Café gourmand offert (4) » : ce que le total additionne, le plus vendu d'abord.
  const vendus = [...noms]
    .map((nom) => ({
      nom,
      n: q.service
        ? null
        : parJour.filter((x) => x.nom === nom).reduce((s, x) => s.plus(toDecimal(x.quantity ?? "0")), toDecimal("0")),
    }))
    .sort((a, b) => (a.n && b.n ? b.n.comparedTo(a.n) : 0) || a.nom.localeCompare(b.nom, "fr"));
  const quand = ditDuCas(q);
  const un = unChiffre;
  const bloc = blocChiffres("ca", d, p, {
    titre: `Ventes : ${mot}, ${quand}`,
    texte: jamais
      ? `Aucune vente de ce produit ${quand}, alors qu'il se vend les autres jours.`
      : unJour
        ? `${n ? `${un(n)} ${n.gte(2) ? "vendus" : "vendu"} ` : ""}${quand}${n ? `, ${formatEUR(ht)} HT` : ` : ${formatEUR(ht)} HT`}.`
        : n
          ? `${un(n.div(ouverts))} par jour en moyenne ${quand}. En tout : ${un(n)} vendus en ${pluriel(ouverts, "jour")}, ${formatEUR(ht)} HT.`
          : `${formatEUR(ht.div(ouverts).round())} HT par jour en moyenne ${quand}. En tout : ${formatEUR(ht)} HT en ${pluriel(ouverts, "jour")}.`,
    points: [
      ...(noms.size > 1
        ? [
            `Compté ensemble : ${vendus
              .slice(0, 5)
              .map((x) => (x.n && n ? `${x.nom} (${un(x.n)})` : x.nom))
              .join(", ")}${noms.size > 5 ? "…" : ""}.`,
          ]
        : []),
      ...(flou.isZero()
        ? []
        : [`${formatEUR(flou)} HT de ce produit n'ont ni service ni heure : ils ne sont pas comptés.`]),
    ],
    chiffres: [],
    certitude: flou.isZero() && sansNom.isZero() ? "sure" : "partielle",
    sources: SOURCE_VENTES,
    aSavoir: [
      ...(dite ? [] : ["Calculé sur les 8 dernières semaines entières."]),
      ...(sansNom.isZero()
        ? []
        : [
            `${formatEUR(sansNom)} HT de ventes de ces jours n'ont pas de nom de produit : ce produit y est peut-être aussi.`,
          ]),
    ],
    liens: lienVentes(d, p),
  });
  return { bloc, quand, n, ht, parJour: n && n.div(ouverts || 1), htParJour: ht.div(ouverts || 1).round() };
}
