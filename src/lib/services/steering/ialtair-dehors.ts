/** Réponses d'IA.LTAIR sur ce qui vient de l'extérieur : météo, événements du quartier, dates de l'État, contrôle sanitaire. */
import type { DeadlineKind } from "@/lib/admin/calendar";
import { Money, formatEUR, toDecimal } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { nomJour, type PeriodeLue } from "@/lib/ialtair/periode";
import type { Bloc } from "@/lib/ialtair/reponse";
import { pathHidden } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { adminCalendar } from "@/lib/services/finance/admin-calendar";
import { listSalesTotals } from "@/lib/services/finance/sales";
import { hygieneInspectionsFor, nearbyEventsFor } from "@/lib/services/steering/public-data";
import { weatherForEstablishment } from "@/lib/services/steering/weather";
import { listEstablishments } from "@/lib/services/account/structure";
import { WEATHER_LABELS, degrees, rainLabel, type DayWeather } from "@/lib/weather/parse";
import { LIGNES_MAX, SITES_MAX, blocChiffres, lienSite, type Demande } from "@/lib/services/steering/ialtair-commun";
import type { DemandeVue } from "@/lib/services/steering/ialtair-synthese";

const frDate = (d: string) => d.split("-").reverse().join("/");
const jourDit = (d: string) => `${nomJour(d)} ${frDate(d).slice(0, 5)}`;
const lus = (d: Demande) => d.sites.slice(0, SITES_MAX);
const nonLus = (d: Demande) =>
  d.sites.length > SITES_MAX ? [`${SITES_MAX} établissements lus sur ${d.sites.length}.`] : [];
/** Jours visés : la période entière, à partir d'aujourd'hui quand elle est en cours ; sinon les prochains jours. */
function jours(d: Demande, parDefaut: number): { p: PeriodeLue; from: string; to: string } {
  const plage = { from: d.today, to: addDaysIso(d.today, parDefaut - 1) };
  const p: PeriodeLue = d.periode
    ? { ...d.periode, enCours: false, period: d.periode.entiere }
    : { nature: "plage", period: plage, entiere: plage, enCours: false, dit: "", parDefaut: false };
  const { from, to } = p.period;
  const debut = d.periode && from < d.today && to >= d.today ? d.today : from;
  return { p: { ...p, period: { from: debut, to } }, from: debut, to };
}

const temps = (w: DayWeather): string =>
  [
    w.icon ? WEATHER_LABELS[w.icon] : null,
    w.tMin !== null && w.tMax !== null
      ? `de ${degrees(w.tMin)} à ${degrees(w.tMax)}`
      : (degrees(w.tMax) ?? degrees(w.tMin)),
    rainLabel(w.rainMm) ? `${rainLabel(w.rainMm)} de pluie` : null,
  ]
    .filter(Boolean)
    .join(", ");

/** « Quel temps fera-t-il samedi ? » : la météo déjà lue pour le planning, à l'adresse de l'établissement. */
export async function meteo(d: Demande): Promise<Bloc> {
  const { p, from, to } = jours(d, 5);
  const sites = await Promise.all(
    lus(d).map(async (s) => ({ s, w: await weatherForEstablishment(d.ctx, s.id, from, to) })),
  );
  const lignes = sites
    .flatMap(({ s, w }) => [...w.days].map(([j, x]) => ({ s, j, dit: temps(x), x })))
    .filter((l) => l.dit)
    .sort((a, b) => a.j.localeCompare(b.j) || a.s.name.localeCompare(b.s.name, "fr"));
  const seule = lignes.length === 1 ? lignes[0]! : null;
  const pluie = new Set(lignes.filter((l) => rainLabel(l.x.rainMm)).map((l) => l.j)).size;
  const prevu = lignes.some((l) => l.x.kind === "prevision");
  return blocChiffres("meteo", d, p, {
    texte: seule
      ? `${seule.s.name}, ${jourDit(seule.j)} : ${seule.dit}.`
      : lignes.length
        ? pluie
          ? `De la pluie ${pluriel(pluie, "jour")} sur ${new Set(lignes.map((l) => l.j)).size}.`
          : "Pas de pluie annoncée ces jours-là."
        : to < d.today
          ? "Je n'ai pas la météo relevée pour ces jours passés."
          : "Je n'ai pas la météo de ces jours. Les prévisions vont jusqu'à dix jours environ, à l'adresse écrite sur la fiche de l'établissement.",
    chiffres: [],
    certitude: lignes.length ? (prevu ? "partielle" : "sure") : "absente",
    sources: lignes.length ? [prevu ? "Prévision MET Norway (CC BY 4.0)" : "Observations Météo-France"] : [],
    ...(lignes.length > 1
      ? {
          tableau: {
            colonnes: ["Jour", ...(sites.length > 1 ? ["Établissement"] : []), "Temps"],
            lignes: lignes.slice(0, 14).map((l) => [jourDit(l.j), ...(sites.length > 1 ? [l.s.name] : []), l.dit]),
            ...(lignes.length > 14 ? { reste: `${lignes.length - 14} autres lignes.` } : {}),
          },
        }
      : {}),
    aSavoir: [...(prevu ? ["C'est une prévision : elle peut changer."] : []), ...nonLus(d)],
    liens: [lienSite(d, "/planning", "Voir le planning")],
  });
}

const PLUIE_MM = "1";
const JOURS_MIN = 6;
/**
 * « Combien on fait quand il pleut ? » : jours de pluie et jours secs déjà passés, comparés au même jour de la semaine et
 * au même établissement, sinon un samedi pluvieux ferait croire que la pluie remplit la salle.
 */
export async function pluieEtVentes(d: Demande): Promise<Bloc> {
  const hier = addDaysIso(d.today, -1);
  const plage = d.periode?.entiere.from && d.periode.entiere.from < hier ? d.periode.entiere : null;
  const from = plage?.from ?? addDaysIso(d.today, -364),
    to = plage && plage.to < hier ? plage.to : hier;
  const p: PeriodeLue = {
    nature: "plage",
    period: { from, to },
    entiere: { from, to },
    enCours: false,
    dit: "les 12 derniers mois",
    parDefaut: !plage,
  };
  const zero = toDecimal("0");
  type Groupe = { pluie: ReturnType<typeof toDecimal>[]; sec: ReturnType<typeof toDecimal>[] };
  const groupes = new Map<string, Groupe>();
  await Promise.all(
    lus(d).map(async (s) => {
      const [w, ventes] = await Promise.all([
        weatherForEstablishment(d.ctx, s.id, from, to),
        listSalesTotals(d.ctx, [s.id], { from, to }),
      ]);
      const ca = new Map<string, typeof zero>();
      for (const v of ventes) ca.set(v.businessDate, (ca.get(v.businessDate) ?? zero).plus(toDecimal(v.amountHt)));
      for (const [jour, ht] of ca) {
        const m = w.days.get(jour);
        if (m?.kind !== "observe" || m.rainMm === null) continue;
        const cle = `${s.id} ${nomJour(jour)}`;
        const g = groupes.get(cle) ?? { pluie: [], sec: [] };
        g[toDecimal(m.rainMm).gte(PLUIE_MM) ? "pluie" : "sec"].push(ht);
        groupes.set(cle, g);
      }
    }),
  );
  const somme = (xs: (typeof zero)[]) => xs.reduce((n, x) => n.plus(x), zero);
  const comparables = [...groupes.values()].filter((g) => g.pluie.length && g.sec.length);
  const nPluie = comparables.reduce((n, g) => n + g.pluie.length, 0),
    nSec = comparables.reduce((n, g) => n + g.sec.length, 0);
  // Ce que ces mêmes jours auraient fait par temps sec, en moyenne.
  const attendu = somme(comparables.map((g) => somme(g.sec).div(g.sec.length).times(g.pluie.length)));
  const fait = somme(comparables.map((g) => somme(g.pluie)));
  const assez = nPluie >= JOURS_MIN && nSec >= JOURS_MIN && attendu.gt(0);
  const ecart = assez ? fait.minus(attendu).div(attendu).times(100).toDecimalPlaces(1) : zero;
  const pct = `${ecart.abs().toString().replace(".", ",")} %`;
  const parJour = (n: typeof zero) => formatEUR(Money.of(n.div(nPluie).toFixed(2)));
  return blocChiffres("meteo", d, p, {
    titre: "Pluie et chiffre d'affaires",
    texte: assez
      ? ecart.abs().lt(2)
        ? "La pluie ne change presque rien à vos ventes."
        : `Les jours de pluie, vous faites ${pct} de ${ecart.isNegative() ? "moins" : "plus"} que les mêmes jours secs.`
      : "Je n'ai pas assez de jours avec la météo relevée et des ventes pour comparer.",
    points: assez
      ? [`En moyenne ${parJour(fait)} HT par jour de pluie, contre ${parJour(attendu)} HT pour les mêmes jours au sec.`]
      : [],
    chiffres: [],
    certitude: assez ? "partielle" : "absente",
    sources: ["Observations Météo-France", "Ventes importées dans ALTAIR"],
    aSavoir: assez
      ? [
          `${pluriel(nPluie, "jour")} de pluie (1 mm ou plus) et ${pluriel(nSec, "jour sec", "jours secs")}, comparés au même jour de la semaine.`,
          "D'autres raisons peuvent jouer : saison, vacances, événements.",
          ...nonLus(d),
        ]
      : nonLus(d),
    liens: [lienSite(d, "/ventes/analyse", "Analyser les ventes")],
  });
}

/** « Y a-t-il un événement dans le quartier ? » : l'agenda public de Paris, à moins d'un kilomètre. */
export async function quartier(d: Demande): Promise<Bloc> {
  const { p, from, to } = jours(d, 7);
  const sites = await Promise.all(lus(d).map(async (s) => ({ s, r: await nearbyEventsFor(d.ctx, s.id, from, to) })));
  const couverts = sites.filter((x) => x.r.covered);
  const lignes = couverts
    .flatMap(({ s, r }) => [...r.byDay].flatMap(([j, x]) => x.items.map((e) => ({ s, j, e }))))
    .sort((a, b) => a.j.localeCompare(b.j) || a.e.distanceM - b.e.distanceM);
  const total = couverts.reduce((n, x) => n + [...x.r.byDay.values()].reduce((m, y) => m + y.count, 0), 0);
  return blocChiffres("quartier", d, p, {
    texte: !couverts.length
      ? "Je ne connais les événements du quartier que pour Paris, avec l'adresse de l'établissement. Je ne peux pas répondre ici."
      : total
        ? `${pluriel(total, "événement")} à moins d'un kilomètre.`
        : "Aucun événement connu à moins d'un kilomètre sur ces jours.",
    chiffres: [],
    certitude: couverts.length ? "partielle" : "absente",
    sources: couverts.length ? ["Que faire à Paris ? (Ville de Paris)"] : [],
    ...(lignes.length
      ? {
          tableau: {
            colonnes: ["Jour", "Événement", "Lieu", "Distance"],
            lignes: lignes
              .slice(0, LIGNES_MAX)
              .map(({ j, e }) => [jourDit(j), e.title, e.venue ?? "Donnée manquante", `${e.distanceM} m`]),
            ...(total > LIGNES_MAX
              ? { reste: `${total - Math.min(lignes.length, LIGNES_MAX)} autres événements.` }
              : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(couverts.length ? ["Un match ou une fête absents de cet agenda ne sont pas comptés."] : []),
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/planning", "Voir le planning")],
  });
}

const GENRES: readonly [mots: RegExp, kind: DeadlineKind, dit: string][] = [
  [/(?<= |^)tva(?= |$)/, "tva", "TVA"],
  [/(?<= |^)(?:urssaf|dsn|cotisations?)(?= |$)/, "social", "URSSAF"],
  [/(?<= |^)(?:impots?|is)(?= |$)/, "impot_societes", "impôt sur les sociétés"],
  [/(?<= |^)cfe(?= |$)/, "cfe", "CFE"],
];
/** « Quand payer la TVA ? », « quand tombe l'URSSAF ? » : les dates calculées avec les réglages de la société. */
export async function echeances(d: DemandeVue): Promise<Bloc> {
  const { deadlines, missing } = await adminCalendar(d.ctx, d.today, 12);
  const societes = new Set(
    (await listEstablishments(d.ctx)).filter((r) => d.ids.includes(r.e.id)).map((r) => r.e.companyId),
  );
  const noms = new Set(d.sites.map((s) => s.name));
  const voulus = GENRES.filter(([re]) => re.test(d.texte));
  const genres = new Set(voulus.map(([, k]) => k));
  const lignes = deadlines.filter(
    (x) =>
      societes.has(x.companyId) &&
      (!x.establishmentName || noms.has(x.establishmentName)) &&
      (!genres.size || genres.has(x.kind)) &&
      (!d.periode || (x.date >= d.periode.entiere.from && x.date <= d.periode.entiere.to)),
  );
  // Un réglage absent n'est signalé que s'il empêche de répondre à la question posée.
  const manque = missing.filter(
    (m) =>
      societes.has(m.companyId) &&
      (m.establishmentId
        ? d.ids.includes(m.establishmentId) && (!genres.size || genres.has("tva"))
        : !genres.size || genres.has("impot_societes")),
  );
  const premier = lignes[0];
  const montant = /(?<= |^)combien(?= |$)/.test(d.texte)
    ? " Le montant exact n'est pas dans ALTAIR : demandez-le à votre comptable ou à votre cabinet de paie."
    : "";
  // Un lien par établissement à régler, avec son nom dès qu'il y en a deux.
  const reglages = [...new Map(manque.map((m) => [m.href.split("#")[0]!, m.establishmentId])).entries()]
    .filter(([h]) => !pathHidden(h.split("?")[0]!, d.view))
    .slice(0, 2)
    .map(([href, id], _, tous) => {
      if (href === "/administration") return { href, label: "Régler l'exercice et l'impôt" };
      const nom = tous.length > 1 && d.sites.find((s) => s.id === id)?.name;
      return { href, label: nom ? `Régler la TVA : ${nom}` : "Régler la TVA dans Banque" };
    });
  return blocChiffres("echeances", d, null, {
    titre: voulus.length
      ? `Prochaines dates : ${voulus.map(([, , dit]) => dit).join(", ")}`
      : "Prochaines dates à payer",
    texte: `${
      premier
        ? `${premier.title} : le ${nomJour(premier.date)} ${frDate(premier.date)}.`
        : manque.length
          ? "Je ne peux pas calculer cette date : il manque un réglage."
          : "Aucune date à payer trouvée sur cette période."
    }${montant}`,
    chiffres: [],
    // Les règles viennent des textes, mais le jour exact est fixé pour chaque entreprise.
    certitude: premier ? "partielle" : "absente",
    sources: [...new Set(lignes.slice(0, LIGNES_MAX).map((x) => x.source))].slice(0, 3),
    ...(lignes.length > 1
      ? {
          tableau: {
            colonnes: ["Date", "À payer ou déclarer", "Pour"],
            lignes: lignes
              .slice(0, LIGNES_MAX)
              .map((x) => [frDate(x.date), x.title, x.establishmentName ?? x.companyName]),
            ...(lignes.length > LIGNES_MAX ? { reste: `${lignes.length - LIGNES_MAX} autres dates sur 12 mois.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(premier ? ["Dates calculées, à confirmer avec votre comptable."] : []),
      ...manque.slice(0, 3).map((m) => `Il manque : ${m.what}.`),
    ],
    liens: reglages,
  });
}

/** « J'ai déjà eu un contrôle sanitaire ? » : le résultat publié par l'État (Alim'confiance). */
export async function controleOfficiel(d: Demande): Promise<Bloc> {
  const xs = await Promise.all(lus(d).map(async (s) => ({ s, h: await hygieneInspectionsFor(d.ctx, s.id) })));
  const lignes = xs
    .flatMap(({ s, h }) => h.inspections.map((i) => ({ s, i })))
    .sort((a, b) => b.i.inspectedOn.localeCompare(a.i.inspectedOn));
  const verifies = xs.filter((x) => x.h.siret && x.h.checkedAt);
  const sansSiret = xs.filter((x) => !x.h.siret).map((x) => x.s.name);
  const dernier = lignes[0];
  return blocChiffres("haccp", d, null, {
    titre: "Contrôles sanitaires officiels",
    texte: dernier
      ? `Dernier contrôle publié : ${dernier.i.levelLabel.toLowerCase()}, le ${frDate(dernier.i.inspectedOn)}${xs.length > 1 ? ` (${dernier.s.name})` : ""}.`
      : verifies.length
        ? "Aucun contrôle n'est publié par l'État sur les 12 derniers mois."
        : "Je ne peux pas le dire : les résultats de l'État n'ont pas encore été lus pour votre établissement.",
    chiffres: [],
    certitude: dernier || verifies.length ? (verifies.length === xs.length ? "sure" : "partielle") : "absente",
    sources: verifies.length ? ["Alim'confiance (ministère de l'Agriculture)"] : [],
    ...(lignes.length > 1
      ? {
          tableau: {
            colonnes: ["Date", "Établissement", "Résultat"],
            lignes: lignes.slice(0, LIGNES_MAX).map(({ s, i }) => [frDate(i.inspectedOn), s.name, i.levelLabel]),
          },
        }
      : {}),
    aSavoir: [
      "L'État ne publie que les contrôles des 12 derniers mois. Une visite plus ancienne n'y est plus.",
      ...(sansSiret.length ? [`SIRET manquant sur la fiche : ${sansSiret.join(", ")}.`] : []),
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/haccp/controle-officiel", "Voir les contrôles officiels")],
  });
}
