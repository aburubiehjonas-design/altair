/** Réponses d'IA.LTAIR aux limites posées sur un service, un mois, les achats ou la carte. Lecture seule. */
import { D, Money, formatEUR, serviceAt, toDecimal, type Figure } from "@/lib/finance";
import { salesSide } from "@/lib/finance/my-money";
import { pluriel } from "@/lib/format/pluriel";
import type { Seuil } from "@/lib/ialtair/seuils";
import { correspond } from "@/lib/ialtair/precision";
import { lirePeriode, nbJours, nomJour, periodeTexte, type PeriodeLue } from "@/lib/ialtair/periode";
import { valeur, type Bloc } from "@/lib/ialtair/reponse";
import { majuscule, normaliser } from "@/lib/ialtair/texte";
import { addDaysIso, monthOf, weekOf } from "@/lib/reports/period";
import { planningCostStrip } from "@/lib/services/team/planning-strip";
import {
  salesByDayAndService,
  salesGrouped,
  salesGroupedByDay,
  salesProductsByService,
} from "@/lib/services/finance/sales";
import { listServicePeriods } from "@/lib/services/finance/sales-settings";
import { menuEngineering } from "@/lib/services/purchasing/menu-engineering";
import { purchasesByDay } from "@/lib/services/purchasing/purchases-analyse";
import { ventes } from "@/lib/services/steering/ialtair-ventes";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import {
  SITES_MAX,
  absent,
  achatsIncomplets,
  blocChiffres,
  borneDite,
  dansLaBorne,
  douzeMois,
  lienPeriode,
  moisDe,
  nomMois,
  nombreFr,
  periodeDe,
  references,
  semaineCourte,
  type Demande,
} from "@/lib/services/steering/ialtair-commun";

type De<G extends Seuil["genre"]> = Extract<Seuil, { genre: G }>;
const frDate = (d: string) => d.split("-").reverse().join("/");
const pct = (d: D) => `${d.toDecimalPlaces(1, D.ROUND_HALF_UP).toString().replace(".", ",")} %`;
const JOURS_NOMS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"] as const;
const rangJour = (j: string) => (new Date(`${j}T12:00:00Z`).getUTCDay() + 6) % 7;
/** « 1 mois sur 12 a … », « Aucun mois … ». */
const compte = (n: number, sur: number, un: string, plusieurs: string, feminin = false) =>
  `${n ? pluriel(n, un, plusieurs) : `${feminin ? "Aucune" : "Aucun"} ${un}`} sur ${sur.toLocaleString("fr-FR")}`;
const auMoinsUnMoisEtDemi = (p: PeriodeLue) => addDaysIso(p.period.from, 45) <= p.period.to;
const LISTE = 12;
const plusAnciennes = (n: number) =>
  n > LISTE ? { reste: `${pluriel(n - LISTE, "ligne plus ancienne", "lignes plus anciennes")}.` } : {};

const POSTES = {
  personnel: { nom: "Masse salariale", de: "une masse salariale", cle: "payrollChargesHt" },
  matiere: { nom: "Coût des marchandises", de: "un coût matière", cle: "costOfGoods" },
  marge: { nom: "Marge brute", de: "une marge brute", cle: "grossMargin" },
  resultat: { nom: "Résultat estimé", de: "un résultat estimé", cle: "operatingResult" },
} as const;

/** « Quels mois la masse salariale a dépassé 35 % ? », « combien de mois en perte ? » : les mois finis, un par un. */
export async function moisA(d: Demande, c: De<"mois_a">): Promise<Bloc> {
  const p =
    d.periode && auMoinsUnMoisEtDemi(d.periode)
      ? d.periode
      : { ...lirePeriode("12 derniers mois", d.today)!, parDefaut: true };
  const poste = POSTES[c.sujet];
  const entiers = moisDe(p.period)
    .filter((m) => m.from.endsWith("-01") && m.to === monthOf(m.from).to && m.to < d.today)
    .slice(-24);
  const lus = await Promise.all(entiers.map(async (m) => ({ m, r: await getOperatingResult(d.ctx, d.ids, m) })));
  const xs = lus.map(({ m, r }) => {
    const f: Figure = r[poste.cle];
    const ca = absent(r.revenueHt) ? null : toDecimal(r.revenueHt.value!);
    // Sans toutes les factures d'achat, ou sans les salaires, un mois paraît plus rentable qu'il n'est.
    const douteux =
      (c.sujet !== "personnel" && (absent(r.costOfGoods) || achatsIncomplets(r))) ||
      (c.sujet === "resultat" && absent(r.payrollChargesHt));
    const part = !absent(f) && ca?.gt(0) ? toDecimal(f.value!).div(ca).times(100) : null;
    return { m, f, part, x: douteux || absent(f) ? null : c.unite === "pct" ? part : toDecimal(f.value!) };
  });
  const connus = xs.filter((x): x is typeof x & { x: D } => x.x !== null);
  const gardes = connus.filter((x) => dansLaBorne(x.x, c));
  const perte = c.sujet === "resultat" && c.unite === "eur" && c.a === "0" && !c.de;
  const gain = c.sujet === "resultat" && c.unite === "eur" && c.de === "0" && !c.a;
  const limite =
    c.unite === "eur"
      ? borneDite(c)
      : c.de && c.a
        ? `entre ${nombreFr(c.de)} et ${nombreFr(c.a)} %`
        : c.de
          ? `${c.compris ? "d'au moins" : "de plus de"} ${nombreFr(c.de)} %`
          : `de moins de ${nombreFr(c.a!)} %`;
  const dit = perte ? "en perte" : gain ? "rentables" : `avec ${poste.de} ${limite}`;
  const pire = [...gardes].sort((a, b) => (c.a && !c.de ? a.x.cmp(b.x) : b.x.cmp(a.x)))[0];
  const manquants = xs.length - connus.length;
  return blocChiffres(c.sujet, d, p, {
    titre: `Mois ${dit}`,
    texte: connus.length
      ? `${compte(gardes.length, connus.length, "mois", "mois")} ${gain && gardes.length < 2 ? "rentable" : dit}${c.unite === "pct" ? " du CA HT" : ""}.${
          pire
            ? ` ${c.a && !c.de ? "Le plus bas" : "Le plus haut"} : ${nomMois(pire.m.from)}, ${c.unite === "pct" ? pct(pire.x) : valeur(pire.f)}.`
            : ""
        }`
      : "Il manque les ventes ou les coûts de ces mois : je ne peux pas les classer.",
    chiffres: [],
    certitude: !connus.length ? "absente" : manquants ? "partielle" : "sure",
    sources: connus[0]?.f.sources ?? [],
    ...(gardes.length
      ? {
          tableau: {
            colonnes: ["Mois", poste.nom, "Part du CA HT"],
            nombres: [1, 2],
            lignes: gardes.map((x) => [nomMois(x.m.from), valeur(x.f), x.part ? pct(x.part) : "Donnée manquante"]),
          },
        }
      : {}),
    aSavoir: [
      "Estimation de gestion d'ALTAIR. Votre comptabilité officielle reste Pennylane.",
      "Seuls les mois finis sont comptés.",
      ...(manquants
        ? [
            `${pluriel(manquants, "mois", "mois")} sans toutes les ventes, les factures d'achat ou les salaires : non classés.`,
          ]
        : []),
    ],
    liens: [{ href: "/finance/resultat", label: "Voir le résultat" }],
  });
}

/** « Combien de jours à plus de 1 000 € d'achats ? » : les factures additionnées par jour, semaine ou mois. */
export async function achatsA(d: Demande, c: De<"achats_a">): Promise<Bloc> {
  const lue = periodeDe(d, "achats");
  const p =
    c.unite === "jours"
      ? lue
      : d.periode && auMoinsUnMoisEtDemi(lue)
        ? lue
        : c.unite === "mois"
          ? { ...lirePeriode("12 derniers mois", d.today)!, parDefaut: true }
          : douzeMois(d);
  const jours = await purchasesByDay(d.ctx, d.ids, p.period);
  const bornes = (j: string) =>
    c.unite === "jours" ? { from: j, to: j } : c.unite === "mois" ? monthOf(j) : weekOf(j);
  const parts = new Map<string, { to: string; ht: Money; factures: number }>();
  for (const { jour, ht, factures } of jours) {
    const b = bornes(jour);
    const x = parts.get(b.from) ?? { to: b.to, ht: Money.zero(), factures: 0 };
    parts.set(b.from, { to: b.to, ht: x.ht.add(Money.of(ht)), factures: x.factures + factures });
  }
  const entiers = [...parts].filter(([from, x]) => from >= p.period.from && x.to <= p.period.to);
  const gardes = entiers.filter(([, x]) => dansLaBorne(x.ht.amount, c));
  const [un, plusieurs] = {
    jours: ["jour", "jours"],
    semaines: ["semaine", "semaines"],
    mois: ["mois", "mois"],
  }[c.unite] as [string, string];
  const nom = (from: string) =>
    c.unite === "mois"
      ? nomMois(from)
      : c.unite === "semaines"
        ? semaineCourte(from)
        : `${nomJour(from)} ${frDate(from)}`;
  return blocChiffres("achats", d, p, {
    titre: `${majuscule(plusieurs)} avec des achats ${borneDite(c)} HT`,
    texte: entiers.length
      ? `${compte(gardes.length, entiers.length, un, plusieurs, c.unite === "semaines")} avec des achats ${borneDite(c)} HT.`
      : parts.size
        ? `Il n'y a pas ${c.unite === "semaines" ? "de semaine entière" : "de mois entier"} avec des factures d'achat sur cette période.`
        : "Aucune facture d'achat sur cette période.",
    chiffres: [],
    certitude: entiers.length ? "sure" : "absente",
    sources: ["Achats › factures fournisseurs"],
    ...(gardes.length
      ? {
          tableau: {
            colonnes: [majuscule(un), "Achats HT", "Factures"],
            nombres: [1, 2],
            lignes: gardes.slice(-LISTE).map(([from, x]) => [nom(from), formatEUR(x.ht), String(x.factures)]),
            ...plusAnciennes(gardes.length),
          },
        }
      : {}),
    aSavoir: [
      `À la date de la facture, avoirs déduits. ${c.unite === "semaines" ? "Les semaines sans facture ne sont pas comptées" : `Les ${plusieurs} sans facture ne sont pas comptés`}.`,
      ...(entiers.length < parts.size
        ? [c.unite === "mois" ? "Un mois incomplet n'est pas compté." : "Une semaine coupée n'est pas comptée."]
        : []),
    ],
    liens: [{ href: "/achats/factures", label: "Voir les factures" }],
  });
}

export const DU_SERVICE = { midi: /midi|dejeuner/, soir: /soir|diner/ } as const;
interface Service {
  jour: string;
  ht: Money;
  /** Ventes du jour dont le service n'est pas connu : elles pourraient en faire partie. */
  flou: Money;
  /** Couverts connus et TTC de leurs tickets : la dépense par couvert (C19-307). */
  assis: number;
  ttcAssis: Money;
  couverts: number;
  couvertsFlous: number | null;
  /** Une vente du service n'a pas ses couverts. */
  sansCouverts: boolean;
}
/** Le service écrit sur la vente, sinon celui que son heure désigne d'après les horaires réglés. */
export function lecteurDeService(horaires: Awaited<ReturnType<typeof listServicePeriods>>) {
  const parSite = new Map<string, { name: string; start: string; end: string }[]>();
  for (const h of horaires)
    parSite.set(h.establishmentId, [
      ...(parSite.get(h.establishmentId) ?? []),
      { name: h.name, start: h.startTime, end: h.endTime },
    ]);
  return (r: { service: string | null; soldTime: string | null; establishmentId: string }) =>
    r.service ?? (r.soldTime ? serviceAt(parSite.get(r.establishmentId) ?? [], r.soldTime) : null);
}

/** Chaque midi (ou soir) de la période, avec ce que la caisse ne permet pas de ranger. */
export async function lireServices(d: Demande, p: PeriodeLue, service: "midi" | "soir", rangs?: readonly number[]) {
  const [rows, horaires] = await Promise.all([
    salesByDayAndService(d.ctx, d.ids, p.period),
    listServicePeriods(d.ctx, d.ids),
  ]);
  const nomDuService = lecteurDeService(horaires);
  const jours = new Map<string, Service>();
  for (const r of rows) {
    if (rangs && !rangs.includes(rangJour(r.businessDate))) continue;
    const x = jours.get(r.businessDate) ?? {
      jour: r.businessDate,
      ht: Money.zero(),
      flou: Money.zero(),
      assis: 0,
      ttcAssis: Money.zero(),
      couverts: 0,
      couvertsFlous: 0,
      sansCouverts: false,
    };
    const nom = nomDuService(r);
    const range = nom !== null;
    if (range && DU_SERVICE[service].test(normaliser(nom))) {
      x.ht = x.ht.add(Money.of(r.amountHt));
      x.assis += r.coversKnown;
      x.ttcAssis = x.ttcAssis.add(Money.of(r.seatedTtc));
      if (r.covers === null) {
        x.couvertsFlous = null;
        x.sansCouverts = true;
      } else x.couverts += r.covers;
    } else if (!range) {
      x.flou = x.flou.add(Money.of(r.amountHt));
      x.couvertsFlous = r.covers === null || x.couvertsFlous === null ? null : x.couvertsFlous + r.covers;
    }
    jours.set(r.businessDate, x);
  }
  return [...jours.values()].sort((a, b) => a.jour.localeCompare(b.jour));
}
export const SOURCE_VENTES = ["Ventes importées dans ALTAIR (la caisse reste la référence)"];
export const lienVentes = (d: Demande, p: PeriodeLue) => [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)];

/** Au-dessus, en dessous, ou impossible à dire quand des ventes n'ont pas leur heure. */
function trierServices(xs: Service[], c: De<"service_a">) {
  const enCouverts = c.mesure === "couverts";
  const mesure = (x: Service) => (enCouverts ? toDecimal(String(x.couverts)) : x.ht.amount);
  /** Ce que vaudrait le service si toutes les ventes sans heure en étaient ; null : on ne sait pas. */
  const auPlus = (x: Service) =>
    enCouverts
      ? x.couvertsFlous === null
        ? null
        : toDecimal(String(x.couverts + x.couvertsFlous))
      : x.ht.add(x.flou).amount;
  const oui: Service[] = [],
    non: Service[] = [],
    flous: Service[] = [];
  for (const x of xs) {
    const bas = mesure(x),
      haut = auPlus(x);
    if (bas.isZero() && haut?.isZero()) continue;
    const { de, a, compris } = c;
    const dedans = dansLaBorne(bas, c) && haut !== null && dansLaBorne(haut, c);
    // Au-dessus d'un montant, des ventes en plus ne changent rien.
    const assez = !a && dansLaBorne(bas, c);
    const jamais =
      (!!a && !dansLaBorne(bas, de ? { a, de: "-1" } : { a })) ||
      (!!de && haut !== null && !dansLaBorne(haut, { de, ...(compris || a ? { compris: true as const } : {}) }));
    (dedans || assez ? oui : jamais ? non : flous).push(x);
  }
  return { oui, non, flous };
}

/** « Les samedis soirs au-dessus de 6 000 € » : chaque soir seul, et non sa journée. */
export async function serviceA(d: Demande, c: De<"service_a">): Promise<Bloc> {
  const p = d.periode ? periodeDe(d, "ca") : c.rangs || c.derniere ? douzeMois(d) : periodeDe(d, "ca");
  const xs = await lireServices(d, p, c.service, c.rangs);
  const enCouverts = c.mesure === "couverts";
  const { oui, non, flous } = trierServices(xs, c);
  if (c.derniere) oui.reverse();
  const jourDit = c.rangs?.map((i) => JOURS_NOMS[i]!) ?? [];
  const [un, plusieurs] =
    jourDit.length === 1
      ? [`${jourDit[0]} ${c.service}`, `${jourDit[0]}s ${c.service}`]
      : [c.service, jourDit.length ? `${jourDit.map((j) => `${j}s`).join(" et ")} ${c.service}` : `${c.service}s`];
  const eur = (n: string) => (enCouverts ? nombreFr(n) : formatEUR(Money.of(n)));
  const quoi = enCouverts ? " couverts" : " HT";
  const limite =
    c.de && c.a
      ? `entre ${eur(c.de)} et ${eur(c.a)}${quoi}`
      : c.de
        ? `à ${c.compris ? "au moins" : "plus de"} ${eur(c.de)}${quoi}`
        : `à moins de ${eur(c.a!)}${quoi}`;
  const juges = oui.length + non.length;
  const montrees = c.derniere ? oui.slice(0, LISTE) : oui.slice(-LISTE);
  return blocChiffres(enCouverts ? "couverts" : "ca", d, p, {
    titre: `${majuscule(plusieurs)} ${limite}`,
    texte: juges
      ? `${c.derniere && oui[0] ? `Le dernier : ${nomJour(oui[0].jour)} ${frDate(oui[0].jour)}. ` : ""}${flous.length ? `${oui.length ? "Au moins " : ""}${compte(oui.length, xs.length, un, plusieurs)} ${limite}${oui.length ? "" : " à coup sûr"}` : `${compte(oui.length, juges, un, plusieurs)} ${limite}`}.${
          flous.length
            ? ` Pour ${pluriel(flous.length, un, plusieurs)}, je ne peux pas trancher : des ventes de la journée n'ont pas leur heure.`
            : ""
        }`
      : xs.length
        ? `Je ne peux pas le dire : trop de ventes n'ont ni service ni heure dans votre caisse pour séparer ${c.service === "midi" ? "le midi" : "le soir"} du reste de la journée.`
        : "Aucune vente n'est importée sur cette période.",
    chiffres: [],
    certitude: juges ? (flous.length ? "partielle" : "sure") : "absente",
    sources: SOURCE_VENTES,
    ...(oui.length
      ? {
          tableau: {
            colonnes: [majuscule(c.service), enCouverts ? "Couverts" : "CA HT"],
            nombres: [1],
            lignes: montrees.map((x) => [
              `${nomJour(x.jour)} ${frDate(x.jour)}`,
              enCouverts ? x.couverts.toLocaleString("fr-FR") : formatEUR(x.ht),
            ]),
            ...plusAnciennes(oui.length),
          },
        }
      : {}),
    aSavoir: [
      ...(oui.some((x) => !x.flou.isZero())
        ? [
            `Ces montants comptent seulement les ventes rangées ${c.service === "midi" ? "au midi" : "au soir"} : le vrai chiffre peut être plus élevé.`,
          ]
        : []),
      ...(flous.length ? ["Réglez les horaires de service et importez l'heure des ventes pour tout classer."] : []),
    ],
    liens: lienVentes(d, p),
  });
}

const huitSemaines = (d: Demande): PeriodeLue => {
  const huit = { from: weekOf(addDaysIso(d.today, -56)).from, to: weekOf(addDaysIso(d.today, -7)).to };
  return {
    nature: "plage",
    period: huit,
    entiere: huit,
    enCours: false,
    dit: "les 8 dernières semaines",
    parDefaut: true,
  };
};

/** « Le meilleur soir de novembre » : les soirs un par un. « De la semaine » : quel soir, en moyenne sur huit semaines. */
export async function servicePalmares(d: Demande, c: De<"service_palmares">): Promise<Bloc> {
  const lue = periodeDe(d, "ca");
  const p: PeriodeLue = c.semaine ? huitSemaines(d) : d.periode && nbJours(lue.period) > 1 ? lue : douzeMois(d);
  const xs = (await lireServices(d, p, c.service, c.rangs)).filter((x) => !x.ht.isZero());
  const flous = xs.filter((x) => !x.flou.isZero()).length;
  const mot = `${c.rangs ? `${JOURS_NOMS[c.rangs[0]!]} ` : ""}${c.service}`;
  const rang = c.sens === "haut" ? "fort" : "faible";
  const classer = <T extends { m: Money }>(ys: T[]) =>
    [...ys].sort((a, b) => (c.sens === "haut" ? b.m.compare(a.m) : a.m.compare(b.m)));
  const lignes = classer(
    c.semaine
      ? JOURS_NOMS.flatMap((j, i) => {
          const ys = xs.filter((x) => rangJour(x.jour) === i);
          return ys.length
            ? [
                {
                  nom: `${j} ${c.service}`,
                  m: Money.sum(ys.map((y) => y.ht))
                    .div(ys.length)
                    .round(),
                  n: ys.length,
                },
              ]
            : [];
        })
      : xs.map((x) => ({ nom: `${nomJour(x.jour)} ${frDate(x.jour)}`, m: x.ht, n: 1 })),
  );
  const tete = lignes[0];
  const place = c.vise === undefined ? -1 : lignes.findIndex((x) => x.nom === `${JOURS_NOMS[c.vise!]} ${c.service}`);
  const ditVise =
    c.vise === undefined || !tete
      ? ""
      : place < 0
        ? `Aucune vente connue le ${JOURS_NOMS[c.vise]} ${c.service} ces 8 dernières semaines. `
        : `Le ${lignes[place]!.nom} fait ${formatEUR(lignes[place]!.m)} HT en moyenne, n° ${place + 1} sur ${lignes.length}. `;
  const moyenne = xs.length
    ? Money.sum(xs.map((x) => x.ht))
        .div(xs.length)
        .round()
    : null;
  return blocChiffres("ca", d, p, {
    titre: c.semaine
      ? `${majuscule(c.service)}s de la semaine, en moyenne`
      : `${c.rangs ? `${majuscule(JOURS_NOMS[c.rangs[0]!]!)}s ${c.service}` : `${majuscule(mot)}s`} les plus ${rang}s`,
    texte:
      tete && moyenne
        ? `${ditVise}Le ${c.semaine ? c.service : mot} le plus ${rang} : ${tete.nom}, ${formatEUR(tete.m)} HT${c.semaine ? " en moyenne" : ""}. La moyenne ${c.service === "midi" ? "des midis" : "des soirs"}${c.rangs ? ` du ${JOURS_NOMS[c.rangs[0]!]}` : ""} : ${formatEUR(moyenne)} HT.`
        : `Je n'ai aucune vente rangée ${c.service === "midi" ? "au midi" : "au soir"} sur cette période : votre caisse doit donner le service ou l'heure.`,
    chiffres: [],
    certitude: !tete ? "absente" : flous ? "partielle" : "sure",
    sources: SOURCE_VENTES,
    ...(tete
      ? {
          tableau: {
            colonnes: c.semaine ? ["Service", "CA HT moyen", "Jours comptés"] : [majuscule(c.service), "CA HT"],
            nombres: c.semaine ? [1, 2] : [1],
            lignes: lignes
              .slice(0, 10)
              .map((x) => (c.semaine ? [x.nom, formatEUR(x.m), String(x.n)] : [x.nom, formatEUR(x.m)])),
          },
        }
      : {}),
    aSavoir: [
      ...(c.vise === undefined
        ? []
        : [
            "Ce sont les ventes, pas le bénéfice. Fermer un service enlève ses achats et ses heures, mais pas le loyer ni les charges fixes.",
          ]),
      ...(flous
        ? [
            `${pluriel(flous, "jour", "jours")} avec des ventes sans service ni heure : elles ne sont dans aucun montant, et l'ordre peut changer.`,
          ]
        : []),
    ],
    liens: lienVentes(d, p),
  });
}

const ACCENTS: Record<string, string> = { entrees: "entrées", bieres: "bières" };
/** « Les plats à plus de 20 € » : le prix moyen encaissé pour un, d'après les ventes. */
export async function prixCarte(d: Demande, c: De<"prix_carte">): Promise<Bloc> {
  const p = periodeDe(d, "ca");
  const parNom = new Map<string, { nom: string; ttc: Money; q: D }>();
  let sansQuantite = 0;
  const quoi = c.quoi;
  // Les boissons ne sont pas des plats ; les autres familles se lisent dans le nom ou la famille de la caisse.
  const estDe = (nom: string | null, groupe: string | null) =>
    !quoi ||
    (quoi === "plats"
      ? salesSide(groupe) !== "drinks"
      : (quoi === "boissons" && salesSide(groupe) === "drinks") || correspond(nom, quoi) || correspond(groupe, quoi));
  const plusieurs = quoi ? (ACCENTS[quoi] ?? quoi) : "produits vendus",
    un = quoi ? plusieurs.slice(0, -1) : "produit vendu",
    feminin = /^(?:boissons|entrees|bieres|pizzas|formules)$/.test(quoi ?? "");
  for (const x of await salesGrouped(d.ctx, d.ids, p.period, "article")) {
    if (!x.nom?.trim() || !estDe(x.nom, x.groupe)) continue;
    const q = x.quantity === null ? null : toDecimal(x.quantity);
    if (!q?.gt(0)) {
      sansQuantite++;
      continue;
    }
    const cle = normaliser(x.nom);
    const y = parNom.get(cle) ?? { nom: x.nom.trim(), ttc: Money.zero(), q: new D(0) };
    parNom.set(cle, { ...y, ttc: y.ttc.add(Money.of(x.amountTtc)), q: y.q.plus(q) });
  }
  const tous = [...parNom.values()].filter((x) => !x.ttc.isZero()).map((x) => ({ ...x, prix: x.ttc.div(x.q).round() }));
  const gardes = tous.filter((x) => dansLaBorne(x.prix.amount, c)).sort((a, b) => b.prix.compare(a.prix));
  return blocChiffres("ca", d, p, {
    titre: `${majuscule(plusieurs)} ${borneDite(c)} TTC`,
    texte: tous.length
      ? `${compte(gardes.length, tous.length, un, plusieurs, feminin)} ${borneDite(c)} TTC.`
      : quoi && !sansQuantite
        ? `Aucune vente de la période n'est rangée dans « ${plusieurs} » par votre caisse.`
        : "Je ne connais pas le prix de vos produits : aucune vente de la période ne donne à la fois un nom et une quantité.",
    chiffres: [],
    certitude: tous.length ? "sure" : "absente",
    sources: SOURCE_VENTES,
    ...(gardes.length
      ? {
          tableau: {
            colonnes: ["Produit", "Prix TTC moyen", "Vendus"],
            nombres: [1, 2],
            lignes: gardes.slice(0, LISTE).map((x) => [x.nom, formatEUR(x.prix), nombreFr(x.q)]),
            ...(gardes.length > LISTE ? { reste: `Les ${LISTE} plus chers sont montrés.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      "C'est le prix moyen encaissé, remises comprises. Un produit jamais vendu sur la période n'y est pas.",
      ...(sansQuantite
        ? [`${pluriel(sansQuantite, "produit", "produits")} sans quantité dans la caisse : non classés.`]
        : []),
    ],
    liens: lienVentes(d, p),
  });
}

/** « Les ventes sans fiche technique » : ce qui est vendu sans que son coût soit connu. */
export async function sansFiche(d: Demande): Promise<Bloc> {
  const p = periodeDe(d, "plats");
  const [m, articles] = await Promise.all([
    menuEngineering(d.ctx, d.ids, p.period),
    salesGrouped(d.ctx, d.ids, p.period, "article"),
  ]);
  const ht = new Map<string, Money>();
  for (const x of articles) {
    const cle = normaliser(x.nom ?? "");
    ht.set(cle, (ht.get(cle) ?? Money.zero()).add(Money.of(x.amountHt)));
  }
  const xs = m.notAnalysed
    .map((x) => ({ ...x, ht: ht.get(normaliser(x.label)) ?? null }))
    .sort((a, b) => (b.ht ?? Money.zero()).compare(a.ht ?? Money.zero()));
  const connus = xs.flatMap((x) => (x.ht ? [x.ht] : []));
  return blocChiffres("plats", d, p, {
    titre: "Ventes sans fiche technique",
    texte: !m.hasSales
      ? "Aucune vente par plat sur cette période."
      : xs.length
        ? `${pluriel(xs.length, "produit vendu n'a", "produits vendus n'ont")} pas de fiche technique avec un coût${connus.length ? `, pour ${formatEUR(Money.sum(connus))} HT de ventes` : ""}.`
        : "Tous les produits vendus sont reliés à une fiche technique avec un coût.",
    chiffres: [],
    certitude: m.hasSales ? "sure" : "absente",
    sources: m.coverage.sources,
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Produit", "CA HT", "Ce qui manque"],
            nombres: [1],
            lignes: xs
              .slice(0, LISTE)
              .map((x) => [x.label, x.ht ? formatEUR(x.ht) : "Donnée manquante", majuscule(x.reason)]),
            ...(xs.length > LISTE
              ? { reste: `Et ${pluriel(xs.length - LISTE, "autre produit", "autres produits")}.` }
              : {}),
          },
        }
      : {}),
    aSavoir: ["Sans fiche reliée, la marge de ces produits n'est pas connue."],
    liens: [{ href: "/menus/correspondances", label: "Relier ventes et fiches" }],
  });
}

/** « Si je baisse la masse salariale de 2 points » : ce que valent ces points sur les ventes du dernier mois fini. */
export async function points(d: Demande, c: De<"points">): Promise<Bloc> {
  const lue = d.periode && d.periode.period.to < d.today ? d.periode : lirePeriode("le mois dernier", d.today)!;
  const p = d.periode === lue ? lue : { ...lue, parDefaut: true };
  const dates = p.nature === "mois" ? nomMois(p.period.from) : periodeTexte(p.period);
  const r = await getOperatingResult(d.ctx, d.ids, p.period);
  const f = c.sujet === "personnel" ? r.payrollChargesHt : r.costOfGoods;
  const connu = !absent(r.revenueHt);
  const ca = connu ? toDecimal(r.revenueHt.value!) : null;
  const part = ca?.gt(0) && !absent(f) ? toDecimal(f.value!).div(ca).times(100) : null;
  const valeurPoints = ca ? Money.of(ca.times(toDecimal(c.points)).div(100).toFixed(2)) : null;
  const n = toDecimal(c.points);
  const dit = `${nombreFr(n)} ${n.gte(2) ? "points" : "point"}`;
  const nom = c.sujet === "personnel" ? "masse salariale" : "coût matière";
  const apres = part ? (c.sens < 0 ? part.minus(n) : part.plus(n)) : null;
  return blocChiffres(c.sujet, d, p, {
    titre: `${majuscule(nom)} : ${dit} de ${c.sens < 0 ? "moins" : "plus"}`,
    texte: valeurPoints
      ? `${majuscule(dit)} de ${nom} ${c.sens < 0 ? "en moins" : "en plus"}, c'est ${formatEUR(valeurPoints)} de résultat ${c.sens < 0 ? "en plus" : "en moins"} pour les ventes de la période (${dates}), avant impôt.${
          part && apres?.gte(0) ? ` La part du CA HT passerait de ${pct(part)} à ${pct(apres)}.` : ""
        }`
      : `Je ne peux pas le calculer : aucune vente n'est importée sur la période (${dates}).`,
    chiffres: connu ? [{ figure: r.revenueHt }] : [],
    certitude: valeurPoints ? "partielle" : "absente",
    aSavoir: ["C'est un calcul, pas une prévision : les ventes sont supposées inchangées."],
    liens: [{ href: "/finance/simulations", label: "Autres simulations" }],
  });
}

/** « Mon panier moyen le midi » : les midis et les soirs côte à côte. */
export async function ticketDuService(d: Demande, c: De<"ticket_service">): Promise<Bloc> {
  const p = periodeDe(d, "couverts");
  const lire = async (service: "midi" | "soir", quand: PeriodeLue = p) => {
    const xs = await lireServices(d, quand, service);
    const n = xs.reduce((s, x) => s + x.assis, 0);
    const ttc = Money.sum(xs.map((x) => x.ttcAssis));
    // Couverts sans service ni heure : `null` si la caisse n'en donne pas le nombre.
    const sansHeure = xs.reduce<number | null>(
      (s, x) => (s === null || x.couvertsFlous === null ? null : s + x.couvertsFlous),
      0,
    );
    return {
      service,
      n,
      sansHeure,
      flou: xs.some((x) => !x.flou.isZero()),
      ticket: n ? ttc.div(n).round() : null,
    };
  };
  const deux = await Promise.all([lire("midi"), lire("soir")]);
  const voulu = deux.find((x) => x.service === c.service)!,
    autre = deux.find((x) => x.service !== c.service)!;
  const de = (s: "midi" | "soir") => `le ${s}`;
  // « Le ticket moyen du soir a baissé ? » : le même service, sur la période d'avant.
  const ref = references(d, p);
  const passe = c.couverts || !voulu.ticket ? null : (await lire(c.service, { ...p, period: ref.avant })).ticket;
  const ecart = passe && !passe.isZero() ? voulu.ticket!.sub(passe).amount.div(passe.amount).times(100) : null;
  const evolue = ecart
    ? ecart.abs().lessThan("0.05")
      ? ` Stable par rapport à la période d'avant (${periodeTexte(ref.avant)}).`
      : ` C'est ${ecart.isNegative() ? "en baisse" : "en hausse"} de ${pct(ecart.abs())} par rapport à la période d'avant (${formatEUR(passe!)}, ${periodeTexte(ref.avant)}).`
    : "";
  // « Combien de couverts le midi en moyenne ? » : le total, et ce qu'il fait par jour de vente.
  const jours = c.couverts && voulu.n ? (await ventes(d, p.period)).parJour.size : 0;
  const parJour =
    jours > 1
      ? ` Soit ${voulu.flou ? "au moins " : ""}${toDecimal(voulu.n).div(jours).toDecimalPlaces(0, D.ROUND_HALF_UP).toString()} par jour de vente (${jours} jours).`
      : "";
  return blocChiffres("couverts", d, p, {
    titre: `${c.couverts ? "Couverts" : "Ticket moyen"} ${de(c.service)}`,
    texte: voulu.ticket
      ? c.couverts
        ? `${voulu.flou ? "Au moins " : ""}${pluriel(voulu.n, "couvert")} ${de(c.service)}, ${formatEUR(voulu.ticket)} TTC par couvert.${parJour} ${majuscule(de(autre.service))} : ${pluriel(autre.n, "couvert")}.${voulu.sansHeure ? ` ${pluriel(voulu.sansHeure, "autre couvert", "autres couverts")} de la caisse ${voulu.sansHeure > 1 ? "n'ont" : "n'a"} ni service ni heure : je ne sais pas où les ranger.` : ""}`
        : `${formatEUR(voulu.ticket)} TTC par couvert ${de(c.service)}${autre.ticket ? `, contre ${formatEUR(autre.ticket)} ${de(autre.service)}` : ""}.${evolue}`
      : voulu.flou
        ? `Je ne peux pas le calculer : des ventes ne sont rangées ni le midi ni le soir. Vérifiez que l'heure est dans l'import de la caisse et que vos services ont leurs horaires.`
        : `Je ne peux pas le calculer : les ventes ou les couverts du ${c.service} ne sont pas connus sur cette période.`,
    chiffres: [],
    certitude: voulu.ticket ? (voulu.flou ? "partielle" : "sure") : "absente",
    sources: SOURCE_VENTES,
    ...(voulu.ticket
      ? {
          tableau: {
            colonnes: ["Service", "Ticket TTC", "Couverts"],
            nombres: [1, 2],
            lignes: deux.map((x) => [
              majuscule(x.service),
              x.ticket ? formatEUR(x.ticket) : "Donnée manquante",
              x.n.toLocaleString("fr-FR"),
            ]),
          },
        }
      : {}),
    aSavoir:
      voulu.ticket && voulu.flou
        ? [
            c.couverts
              ? "Des ventes n'ont ni service ni heure : leurs couverts ne sont pas comptés ici."
              : "Des ventes n'ont ni service ni heure : elles ne sont dans aucun des deux tickets.",
          ]
        : [],
    liens: lienVentes(d, p),
  });
}

/** « Combien va me coûter le planning de la semaine prochaine ? » : le même coût que sous le planning. */
export async function coutDuPlanning(d: Demande): Promise<Bloc> {
  const semaine = weekOf((d.periode ?? lirePeriode("cette semaine", d.today)!).entiere.from);
  const p: PeriodeLue = {
    nature: "semaine",
    period: semaine,
    entiere: semaine,
    enCours: false,
    dit: "la semaine en cours",
    parDefaut: !d.periode,
  };
  const lus = d.sites.slice(0, SITES_MAX);
  const xs = await Promise.all(
    lus.map(async (s) => {
      const { week: w, laborSeen } = await planningCostStrip(d.ctx, s.id, semaine.from);
      return { s, w, reserve: !laborSeen && w.cost === null && w.plannedMinutes > w.missingRateMinutes };
    }),
  );
  const poses = xs.filter((x) => x.w.plannedMinutes > 0);
  const couts = poses.flatMap((x) => (x.w.cost === null ? [] : [Money.of(x.w.cost)]));
  const minutes = poses.reduce((n, x) => n + x.w.plannedMinutes, 0);
  const sansTaux = poses.reduce((n, x) => n + x.w.missingRateMinutes, 0);
  const reserve = poses.some((x) => x.reserve);
  const complet = couts.length === poses.length && !sansTaux && poses.every((x) => x.w.loaded);
  const heures = (m: number) =>
    `${Math.floor(m / 60).toLocaleString("fr-FR")} h${m % 60 ? ` ${String(m % 60).padStart(2, "0")}` : ""}`;
  return blocChiffres("personnel", d, p, {
    titre: "Coût du planning",
    texte: !poses.length
      ? "Aucun horaire n'est posé sur cette semaine : il n'y a pas encore de coût."
      : couts.length
        ? `${formatEUR(Money.sum(couts))} pour ${heures(minutes)} posées.`
        : reserve
          ? `${heures(minutes)} posées. Leur coût est réservé aux personnes qui lisent la paie ou la Finance.`
          : `${heures(minutes)} posées, mais aucun taux horaire n'est connu : je ne peux pas donner le coût.`,
    chiffres: [],
    certitude: !poses.length || !couts.length ? "absente" : complet ? "sure" : "partielle",
    sources: ["Planning", "Contrats de l'équipe"],
    ...(couts.length
      ? {
          tableau: {
            colonnes: ["Établissement", "Heures", "Coût", "Part des ventes prévues"],
            nombres: [1, 2, 3],
            lignes: poses.map((x) => [
              x.s.name,
              heures(x.w.plannedMinutes),
              x.w.cost === null ? (x.reserve ? "Réservé" : "Donnée manquante") : formatEUR(Money.of(x.w.cost)),
              x.w.costPct === null ? (x.reserve ? "Réservé" : "Donnée manquante") : pct(toDecimal(x.w.costPct)),
            ]),
          },
        }
      : {}),
    aSavoir: [
      ...(sansTaux ? [`${heures(sansTaux)} sans taux horaire : elles ne sont pas dans le coût.`] : []),
      ...(poses.some((x) => x.w.cost !== null && !x.w.loaded)
        ? ["Les cotisations patronales ne sont pas toutes comptées : réglez leur taux dans Masse salariale."]
        : []),
      ...(d.sites.length > lus.length ? [`Je lis ${SITES_MAX} établissements au plus.`] : []),
    ],
    liens: [{ href: "/planning", label: "Voir le planning" }],
  });
}

/** Les produits additionnés par nom, classés par chiffre d'affaires. */
function classer(
  rows: readonly { nom: string | null; quantity: string | null; amountHt: string }[],
  sens: "haut" | "bas",
) {
  const parNom = new Map<string, { nom: string; ht: Money; q: D | null }>();
  for (const r of rows) {
    const cle = normaliser(r.nom!);
    const x = parNom.get(cle) ?? { nom: r.nom!.trim(), ht: Money.zero(), q: new D(0) };
    parNom.set(cle, {
      ...x,
      ht: x.ht.add(Money.of(r.amountHt)),
      q: x.q && r.quantity !== null ? x.q.plus(toDecimal(r.quantity)) : null,
    });
  }
  return [...parNom.values()].sort((a, b) => (sens === "haut" ? b.ht.compare(a.ht) : a.ht.compare(b.ht)));
}

/** « Qu'est-ce qui se vend le mieux le soir ? » : les ventes dont la caisse donne le service ou l'heure, et rien d'autre. */
export async function ventesDuMoment(d: Demande, c: De<"ventes_du_service">): Promise<Bloc> {
  const p = !c.rangs
    ? periodeDe(d, "meilleures_ventes")
    : d.periode && nbJours(d.periode.period) > 7
      ? d.periode
      : huitSemaines(d);
  const [toutes, horaires] = await Promise.all([
    salesProductsByService(d.ctx, d.ids, p.period),
    listServicePeriods(d.ctx, d.ids),
  ]);
  const nomDuService = lecteurDeService(horaires);
  const lues = toutes
    .filter((r) => !c.rangs || c.rangs.includes(r.isoDay - 1))
    .map((r) => ({ nom: r.product, quantity: r.quantity, amountHt: r.amountHt, service: nomDuService(r) }));
  const ranges = lues.filter((r) => r.service !== null && DU_SERVICE[c.service].test(normaliser(r.service)));
  const nommes = classer(
    ranges.filter((r) => r.nom?.trim()),
    c.sens,
  );
  // Un café offert vend zéro euro par nature : il n'est pas un produit qui se vend mal.
  const payes = nommes.filter((x) => !x.ht.isZero());
  const xs = payes.length ? payes : nommes;
  const flou = Money.sum(
    lues.filter((r) => r.service === null || (ranges.includes(r) && !r.nom?.trim())).map((r) => Money.of(r.amountHt)),
  );
  const quand = c.rangs ? (c.rangs.length > 1 ? "le week-end, " : `le ${JOURS_NOMS[c.rangs[0]!]} `) : "le ";
  const dit = c.rangs && c.rangs.length > 1 ? `${quand}le ${c.service}` : `${quand}${c.service}`;
  return blocChiffres("meilleures_ventes", d, p, {
    titre: `Produits les ${c.sens === "haut" ? "plus" : "moins"} vendus ${dit}`,
    texte: xs[0]
      ? `${c.sens === "haut" ? "En tête" : "En bas de la liste"} ${dit} : ${xs[0].nom}, ${formatEUR(xs[0].ht)} HT.${flou.isZero() ? "" : ` ${formatEUR(flou)} HT de ventes n'ont pas d'heure ou pas de nom de produit : je ne les compte pas.`}`
      : lues.length
        ? `Vos ventes de cette période ne donnent pas leur heure pour ${dit} : je ne peux pas les classer.`
        : "Aucun produit vendu n'est connu sur cette période.",
    chiffres: [],
    certitude: !xs.length ? "absente" : flou.isZero() ? "sure" : "partielle",
    sources: SOURCE_VENTES,
    ...(xs.length ? { tableau: tableauDesVentes(xs) } : {}),
    aSavoir: ["Classement par chiffre d'affaires HT."],
    liens: lienVentes(d, p),
  });
}
const tableauDesVentes = (xs: ReturnType<typeof classer>) => ({
  colonnes: ["Produit", "Quantité", "CA HT"],
  nombres: [1, 2],
  lignes: xs.slice(0, 5).map((x) => [x.nom, x.q ? nombreFr(x.q) : "Donnée manquante", formatEUR(x.ht)]),
});

/** « Ce qui se vend le mieux le dimanche » : les dimanches des huit dernières semaines, ou de la période écrite. */
export async function ventesDuJour(d: Demande, c: De<"ventes_du_jour">): Promise<Bloc> {
  const p = d.periode && nbJours(d.periode.period) > 7 ? d.periode : huitSemaines(d);
  const rows = (await salesGroupedByDay(d.ctx, d.ids, p.period)).filter(
    (r) => r.nom?.trim() && c.rangs.includes(rangJour(r.jour)),
  );
  const xs = classer(rows, c.sens);
  const jours = new Set(rows.map((r) => r.jour)).size;
  const dit = c.rangs.length > 1 ? "le week-end" : `le ${JOURS_NOMS[c.rangs[0]!]}`;
  return blocChiffres("meilleures_ventes", d, p, {
    titre: `Produits les ${c.sens === "haut" ? "plus" : "moins"} vendus ${dit}`,
    texte: xs[0]
      ? `${c.sens === "haut" ? "En tête" : "En bas de la liste"} ${dit} : ${xs[0].nom}, ${formatEUR(xs[0].ht)} HT sur ${pluriel(jours, "jour")}.`
      : `Aucun produit vendu n'est connu ${dit} sur cette période.`,
    chiffres: [],
    certitude: xs.length ? "sure" : "absente",
    sources: SOURCE_VENTES,
    ...(xs.length ? { tableau: tableauDesVentes(xs) } : {}),
    aSavoir: ["Classement par chiffre d'affaires HT."],
    liens: lienVentes(d, p),
  });
}
