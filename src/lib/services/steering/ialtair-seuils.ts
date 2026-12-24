/** Réponses d'IA.LTAIR aux limites posées sur un service, un mois, les achats ou la carte. Lecture seule. */
import { D, Money, formatEUR, serviceAt, toDecimal, type Figure } from "@/lib/finance";
import { salesSide } from "@/lib/finance/my-money";
import { pluriel } from "@/lib/format/pluriel";
import type { Seuil } from "@/lib/ialtair/seuils";
import { correspond } from "@/lib/ialtair/precision";
import { lirePeriode, nbJours, nomJour, type PeriodeLue } from "@/lib/ialtair/periode";
import { valeur, type Bloc } from "@/lib/ialtair/reponse";
import { majuscule, normaliser } from "@/lib/ialtair/texte";
import { addDaysIso, monthOf, weekOf } from "@/lib/reports/period";
import { salesByDayAndService, salesGrouped } from "@/lib/services/finance/sales";
import { listServicePeriods } from "@/lib/services/finance/sales-settings";
import { menuEngineering } from "@/lib/services/purchasing/menu-engineering";
import { purchasesByDay } from "@/lib/services/purchasing/purchases";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import {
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

const DU_SERVICE = { midi: /midi|dejeuner/, soir: /soir|diner/ } as const;
interface Service {
  jour: string;
  ht: Money;
  /** Ventes du jour dont le service n'est pas connu : elles pourraient en faire partie. */
  flou: Money;
  couverts: number;
  couvertsFlous: number | null;
}
/** Chaque midi (ou soir) de la période, avec ce que la caisse ne permet pas de ranger. */
async function lireServices(d: Demande, p: PeriodeLue, service: "midi" | "soir", rangs?: readonly number[]) {
  const [rows, horaires] = await Promise.all([
    salesByDayAndService(d.ctx, d.ids, p.period),
    listServicePeriods(d.ctx, d.ids),
  ]);
  const parSite = new Map<string, { name: string; start: string; end: string }[]>();
  for (const h of horaires)
    parSite.set(h.establishmentId, [
      ...(parSite.get(h.establishmentId) ?? []),
      { name: h.name, start: h.startTime, end: h.endTime },
    ]);
  const jours = new Map<string, Service>();
  for (const r of rows) {
    if (rangs && !rangs.includes(rangJour(r.businessDate))) continue;
    const x = jours.get(r.businessDate) ?? {
      jour: r.businessDate,
      ht: Money.zero(),
      flou: Money.zero(),
      couverts: 0,
      couvertsFlous: 0,
    };
    const nom = r.service ?? (r.soldTime ? serviceAt(parSite.get(r.establishmentId) ?? [], r.soldTime) : null);
    const range = nom !== null;
    if (range && DU_SERVICE[service].test(normaliser(nom))) {
      x.ht = x.ht.add(Money.of(r.amountHt));
      if (r.covers === null) x.couvertsFlous = null;
      else x.couverts += r.covers;
    } else if (!range) {
      x.flou = x.flou.add(Money.of(r.amountHt));
      x.couvertsFlous = r.covers === null || x.couvertsFlous === null ? null : x.couvertsFlous + r.covers;
    }
    jours.set(r.businessDate, x);
  }
  return [...jours.values()].sort((a, b) => a.jour.localeCompare(b.jour));
}
const SOURCE_VENTES = ["Ventes importées dans ALTAIR (la caisse reste la référence)"];
const lienVentes = (d: Demande, p: PeriodeLue) => [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)];

/** « Les samedis soirs au-dessus de 6 000 € » : chaque soir seul, et non sa journée. */
export async function serviceA(d: Demande, c: De<"service_a">): Promise<Bloc> {
  const p = d.periode ? periodeDe(d, "ca") : c.rangs || c.derniere ? douzeMois(d) : periodeDe(d, "ca");
  const xs = await lireServices(d, p, c.service, c.rangs);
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

/** « Le meilleur soir de novembre » : les soirs un par un. « De la semaine » : quel soir, en moyenne sur huit semaines. */
export async function servicePalmares(d: Demande, c: De<"service_palmares">): Promise<Bloc> {
  const huit = { from: weekOf(addDaysIso(d.today, -56)).from, to: weekOf(addDaysIso(d.today, -7)).to };
  const lue = periodeDe(d, "ca");
  const p: PeriodeLue = c.semaine
    ? { nature: "plage", period: huit, entiere: huit, enCours: false, dit: "les 8 dernières semaines", parDefaut: true }
    : d.periode && nbJours(lue.period) > 1
      ? lue
      : douzeMois(d);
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
        ? `Le ${c.semaine ? c.service : mot} le plus ${rang} : ${tete.nom}, ${formatEUR(tete.m)} HT${c.semaine ? " en moyenne" : ""}. La moyenne ${c.service === "midi" ? "des midis" : "des soirs"}${c.rangs ? ` du ${JOURS_NOMS[c.rangs[0]!]}` : ""} : ${formatEUR(moyenne)} HT.`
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
    aSavoir: flous
      ? [
          `${pluriel(flous, "jour", "jours")} avec des ventes sans service ni heure : elles ne sont dans aucun montant, et l'ordre peut changer.`,
        ]
      : [],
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
