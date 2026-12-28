/**
 * Une date tapée dans la recherche (« 23/12 », « 23 décembre 2025 », « hier ») ouvre ce qui s'est passé ce jour-là : les
 * ventes, le planning, les pointages, les relevés. Règles pures ; les liens suivent les droits de chaque page (tour 15).
 */
import { sansAccent } from "@/lib/format/sans-accent";
import { isCalendarDay } from "@/lib/format/date-heure";
import { addDaysIso } from "@/lib/reports/period";
import { publicHolidays } from "@/lib/forecast/calendar";
import { mondayOf } from "@/lib/team/planning";
import { isLinkWord, sansPronom, withoutPeriod } from "@/lib/search/phrase";
import type { SearchGroup } from "@/lib/services/core/search";

const MOIS = [
  ["janvier", "janv"],
  ["fevrier", "fevr", "fev"],
  ["mars"],
  ["avril", "avr"],
  ["mai"],
  ["juin"],
  ["juillet", "juil"],
  ["aout"],
  ["septembre", "sept"],
  ["octobre", "oct"],
  ["novembre", "nov"],
  ["decembre", "dec"],
];
const PROCHES: Record<string, number> = { "avant-hier": -2, hier: -1, "aujourd'hui": 0, demain: 1, "apres-demain": 2 };
/** « Ce soir », « cet après-midi » : aujourd'hui, comme dans « qui travaille ce soir » (C08-257). */
const CE_JOUR = /\bce(?:t|tte)? (?:matin|midi|soir|nuit|apres[- ]midi)\b/;
const JOUR = /^(?:le )?(?:(lun|mar|mer|jeu|ven|sam|dim)(?:di|credi|dredi|edi|anche|\.)? )?/;

/** Date ISO tapée, ou null. Sans année, la plus proche d'aujourd'hui : « 28/12 » le 3 janvier, c'est l'an dernier. */
export function typedDay(raw: string, today: string): string | null {
  const q = sansAccent(raw)
    .trim()
    .replace(/\s+/g, " ")
    // « 15 / 12 / 2026 », « 15dec », « 15/12/2026 12h30 » : copié d'un ticket ou tapé vite.
    .replace(/(\d) ?([/.-]) ?(?=\d)/g, "$1$2")
    .replace(/^(\d{1,2})(?=[a-z]{3,})/, "$1 ")
    .replace(/(\d{4}) (?:a )?\d{1,2}[h:]\d{0,2}$/, "$1")
    .replace(/^(\d{4})[/.](\d{2})[/.](\d{2})$/, "$1-$2-$3")
    .replace(/^(\d{2})(?: (\d{2}) |(\d{2}))(20\d{2})$/, "$1/$2$3/$4");
  if (new RegExp(`^${CE_JOUR.source}$`).test(q)) return today;
  if (Object.hasOwn(PROCHES, q)) return addDaysIso(today, PROCHES[q]!);
  const weekday = JOUR.exec(q)![1];
  const text = q.replace(JOUR, "");
  const gap = (d: string) => Math.abs(Date.parse(d) - Date.parse(today));
  const nearest = (days: string[]) => days.filter((d) => isCalendarDay(d)).sort((a, b) => gap(a) - gap(b))[0] ?? null;
  // « Mardi 15 », « le 15 » : le plus proche, qui tombe bien ce jour de la semaine.
  if (text !== q && /^\d{1,2}(?:er)?$/.test(text)) {
    const index = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1;
    return nearest(
      Array.from({ length: weekday ? 25 : 3 }, (_, i) => index + i - (weekday ? 12 : 1))
        .map(
          (n) =>
            `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}-${text.replace("er", "").padStart(2, "0")}`,
        )
        .filter((d) => isCalendarDay(d))
        .filter((d) => !weekday || SEMAINE[new Date(`${d}T12:00:00Z`).getUTCDay()]!.startsWith(weekday)),
    );
  }
  if (isCalendarDay(text)) return text;
  const n = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?$/.exec(text);
  const m = n ? null : /^(\d{1,2})(?:er)? ([a-z]+)\.?(?: (\d{4}|\d{2}))?$/.exec(text);
  const day = (n ?? m)?.[1];
  if (!day) return null;
  // « 12.50 » ou « 12-50 » n'est pas une date : le mois est contrôlé avec le jour.
  const month = n ? Number(n[2]) : MOIS.findIndex((names) => names.includes(m![2]!)) + 1;
  const year = (n ?? m)![3];
  const iso = (y: number) => `${y}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
  if (year) {
    const d = iso(Number(year.length === 2 ? `20${year}` : year));
    return isCalendarDay(d) ? d : null;
  }
  const y = Number(today.slice(0, 4));
  return nearest([y - 1, y, y + 1].map(iso));
}

/** Ce que la phrase demande à voir, page par page. */
const SALES = /\b(ventes?|vendus?|ca|chiffre|affaires|resultat|benefice|argent|recettes?|gagne)\b/;
const PLANNING = /\b(planning|travail\w*|equipe|horaires?|shifts?|absen\w+|repos)\b/;
const CLOCK = /\b(point\w+|emargement|heures?|retards?)\b/;
const BOOKINGS = /\b(reserv\w+|couverts?|tables?)\b/;
const READINGS = /\b(temperatures?|releves?|frigos?|haccp|hygiene)\b/;

/**
 * « Ventes du 1er janvier », tapé fin décembre : le plus proche est dans cinq jours et n'a pas de ventes ; c'est le dernier
 * passé (C08-266). Un jour et un mois sans année seulement : « demain » reste demain.
 */
function dejaPasse(raw: string, phrase: string, d: string, today: string): string {
  const without = /^\D*\d{1,2}(?:er)?(?: ?[/.-] ?\d{1,2}| ?\p{L}{3,}\.?)$/u.test(raw.trim());
  if (d <= today || !without || PLANNING.test(phrase) || BOOKINGS.test(phrase)) return d;
  if (![SALES, CLOCK, READINGS].some((r) => r.test(phrase))) return d;
  const last = `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;
  return isCalendarDay(last) ? last : d;
}

/**
 * Liens de la journée tapée. `phrase` est la recherche entière (tour 25) : « températures d'hier » montre d'abord les
 * relevés. Une phrase qui parle d'autre chose (« avis d'hier ») rend le groupe `weak` : la page citée passe devant.
 */
export function dayGroup(
  raw: string,
  today: string,
  can: (permission: string) => boolean,
  phrase: string = raw,
): SearchGroup | null {
  const typed = typedDay(raw, today);
  if (!typed) return null;
  const d = dejaPasse(raw, sansAccent(phrase), typed, today);
  const past = d <= today;
  const links = [
    {
      title: "Ventes et résultat du jour",
      detail: "Finance",
      href: `/finance/mon-argent?from=${d}&to=${d}`,
      ok: past && can("finance.view") && can("sales.view"),
      words: SALES,
    },
    {
      title: "Planning du jour",
      detail: "RH & Planning",
      href: `/planning?semaine=${mondayOf(d)}&vue=jour&jour=${d}`,
      ok: can("team.view"),
      words: PLANNING,
    },
    {
      title: "Pointages du jour",
      detail: "RH & Planning",
      href: `/pointeuse/emargement?d=${d}`,
      ok: past && can("clock.manage"),
      words: CLOCK,
    },
    {
      title: "Relevés de température du jour",
      detail: "HACCP",
      href: `/haccp/historique?from=${d}&to=${d}`,
      ok: past && can("haccp.view"),
      words: READINGS,
    },
  ];
  const asked = sansAccent(phrase);
  // Seulement si la phrase parle de réservations : la page ne montre que les jours à venir.
  if (d >= today && BOOKINGS.test(asked))
    links.push({
      title: "Réservations du jour",
      detail: "Marketing",
      href: `/reservations-google?j=${d}#jour-${d}`,
      ok: can("reservations.view"),
      words: BOOKINGS,
    });
  const cited = (l: (typeof links)[number]) => l.words.test(asked);
  const shown = links.filter((l) => l.ok);
  const items = [...shown.filter(cited), ...shown.filter((l) => !cited(l))].map(({ title, detail, href }) => ({
    id: `jour:${href}`,
    title,
    detail,
    href,
  }));
  const label = new Date(`${d}T12:00:00Z`)
    .toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .replace(/ 1 /, " 1er ");
  const elsewhere = !!withoutPeriod(phrase) && !shown.some(cited);
  return items.length
    ? { key: "jour", label: label[0]!.toUpperCase() + label.slice(1), items, ...(elsewhere ? { weak: true } : {}) }
    : null;
}

const SEMAINE = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const upper = (v: string) => v[0]!.toUpperCase() + v.slice(1);
const inFrench = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", { ...options, timeZone: "UTC" }).replace(/^1 /, "1er ");

interface TypedPeriod {
  kind: "jour" | "semaine" | "mois" | "annee";
  from: string;
  to: string;
}

/**
 * Période dite sans date (tour 29) : « samedi », « semaine dernière », « mois prochain », « décembre », « 2025 ».
 * `ahead` : la phrase parle du planning, « samedi » est donc celui qui vient ; pour des ventes, c'est le dernier passé.
 */
function typedPeriod(text: string, today: string, ahead: boolean | null): TypedPeriod | null {
  const week = (d: string): TypedPeriod => ({ kind: "semaine", from: mondayOf(d), to: addDaysIso(mondayOf(d), 6) });
  const first = (index: number) => `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
  const month = (index: number): TypedPeriod => ({
    kind: "mois",
    from: first(index),
    to: addDaysIso(first(index + 1), -1),
  });
  const year = (y: number): TypedPeriod => ({ kind: "annee", from: `${y}-01-01`, to: `${y}-12-31` });
  // « 12/2026 » : un mois écrit en chiffres.
  const digits = /^(0?[1-9]|1[0-2])[/.-](20\d{2})$/.exec(text);
  if (digits) return month(Number(digits[2]) * 12 + Number(digits[1]) - 1);
  const m =
    /^(?:(semaine|mois|annee|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)|(?:mois )?([a-z]+)(?: (20\d{2}))?|(?:annee )?(20\d{2}))(?: (derniere?|passee?|prochaine?|cours))?$/.exec(
      // « La dernière semaine » se lit comme « la semaine dernière ».
      text.replace(/^(derniere?|prochaine?) (\S+)$/, "$2 $1"),
    );
  if (!m) return null;
  const [, unit, name, nameYear, onlyYear, side] = m;
  const step = !side || side === "cours" ? 0 : side.startsWith("prochain") ? 1 : -1;
  const y = Number(today.slice(0, 4));
  const thisMonth = y * 12 + Number(today.slice(5, 7)) - 1;
  if (onlyYear) return step ? null : year(Number(onlyYear));
  if (unit === "semaine") return week(addDaysIso(today, 7 * step));
  if (unit === "mois") return month(thisMonth + step);
  if (unit === "annee") return year(y + step);
  if (unit) {
    // Écart jusqu'au prochain jour de ce nom : 0 si c'est aujourd'hui.
    const gap = (SEMAINE.indexOf(unit) - new Date(`${today}T12:00:00Z`).getUTCDay() + 7) % 7;
    const future = step > 0 || (step === 0 && (ahead ?? gap <= 3));
    const d = addDaysIso(today, gap === 0 ? 7 * step : future ? gap : gap - 7);
    return { kind: "jour", from: d, to: d };
  }
  const index = MOIS.findIndex((names) => names.includes(name!));
  if (index < 0 || (nameYear && step)) return null;
  if (nameYear) return month(Number(nameYear) * 12 + index);
  // Le mois déjà commencé le plus récent ; pour le planning, le plus proche.
  const latest = thisMonth - ((((thisMonth - (y * 12 + index)) % 12) + 12) % 12);
  const next = step > 0 || (step === 0 && ahead && latest + 12 - thisMonth < thisMonth - latest);
  return month(next ? latest + 12 : step < 0 && latest === thisMonth ? latest - 12 : latest);
}

/** Jours de fête comme on les écrit, sans mot de liaison : « réveillon de Noël », « jour de l'an ». */
const FETES: readonly [RegExp, (y: number) => string | undefined][] = [
  [/^(?:reveillon|veille) noel$/, (y) => `${y}-12-24`],
  [/^noel$/, (y) => `${y}-12-25`],
  [/^(?:reveillon(?: (?:nouvel an|jour an|saint sylvestre))?|(?:saint|st)[- ]sylvestre)$/, (y) => `${y}-12-31`],
  [/^(?:nouvel an|jour an)$/, (y) => `${y}-01-01`],
  [/^(?:saint|st)[- ]valentin$/, (y) => `${y}-02-14`],
  ...(
    [
      [/^lundi paques$/, "Lundi de Pâques"],
      [/^(?:jeudi )?ascension$/, "Ascension"],
      [/^(?:lundi )?pentecote$/, "Lundi de Pentecôte"],
      [/^toussaint$/, "Toussaint"],
      [/^armistice$/, "Armistice 1918"],
    ] as const
  ).map(([r, label]): [RegExp, (y: number) => string | undefined] => [
    r,
    (y) => publicHolidays(y).find((h) => h.label === label)?.date,
  ]),
];

type Side = "prochain" | "proche" | "passe";

/**
 * Jour de fête, numéro de semaine ou quantième, à côté d'un sujet seulement (C08-266) : « réservations nouvel an », « planning
 * semaine 1 », « qui travaille le 31 ». Pour une réservation, le prochain ; pour le planning, le plus
 * proche ; pour des ventes ou des relevés, le dernier passé.
 */
function namedPeriod(text: string, phrase: string, today: string, side: Side): TypedPeriod | null {
  const y = Number(today.slice(0, 4));
  const pick = (days: (string | undefined)[], start = (d: string) => d): string | null => {
    const valid = days.filter((d): d is string => !!d && isCalendarDay(d)).sort();
    if (side === "passe") return valid.reverse().find((d) => d <= today) ?? null;
    if (side === "prochain") return valid.find((d) => d >= start(today)) ?? null;
    const gap = (d: string) => Math.abs(Date.parse(d) - Date.parse(start(today)));
    return valid.sort((a, b) => gap(a) - gap(b))[0] ?? null;
  };
  const day = (d: string | null | undefined): TypedPeriod | null => (d ? { kind: "jour", from: d, to: d } : null);
  const [, bare, year] = /^(.*?)(?: (20\d{2}))?$/.exec(text)!;
  const fete = FETES.find(([r]) => r.test(bare!))?.[1];
  if (fete) return day(year ? fete(Number(year)) : pick([y - 1, y, y + 1].map(fete)));
  const week = /^semaine (?:n° ?)?(\d{1,2})$/.exec(bare!);
  if (week) {
    // Semaine ISO : celle du 4 janvier est la première ; la 53 n'existe que certaines années.
    const n = Number(week[1]);
    const monday = (of: number) => {
      const d = addDaysIso(mondayOf(`${of}-01-04`), 7 * (n - 1));
      return n >= 1 && d < mondayOf(`${of + 1}-01-04`) ? d : undefined;
    };
    const from = year ? monday(Number(year)) : pick([y - 1, y, y + 1].map(monday), mondayOf);
    return from ? { kind: "semaine", from, to: addDaysIso(from, 6) } : null;
  }
  // « Le 31 », « le 1er » : jamais un nombre seul, qui peut être un numéro.
  const date = year ? null : /^(\d{1,2})(?:er)?$/.exec(bare!);
  if (!date || !new RegExp(`\\ble ${bare}\\b`).test(sansAccent(phrase))) return null;
  const index = y * 12 + Number(today.slice(5, 7)) - 1;
  return day(
    pick(
      [-2, -1, 0, 1, 2].map(
        (i) =>
          `${Math.floor((index + i) / 12)}-${String(((index + i) % 12) + 1).padStart(2, "0")}-${date[1]!.padStart(2, "0")}`,
      ),
    ),
  );
}

/** Pages RH qui se lisent mois par mois (C08-268). `ahead` : on demande aussi bien le mois qui vient. */
const MENSUELLES: readonly {
  words: RegExp;
  ahead: boolean;
  pages: readonly (readonly [title: string, path: string, permission: string])[];
}[] = [
  {
    words: /\b(?:conges?|vacances)(?: payes?)?\b/,
    ahead: true,
    pages: [
      ["Absences", "/rh/absences", "team.view"],
      ["Congés payés", "/rh/conges", "team.view"],
    ],
  },
  {
    words: /\b(?:absen\w+|arrets?(?: maladie)?|maladies?)\b/,
    ahead: true,
    pages: [["Absences", "/rh/absences", "team.view"]],
  },
  {
    words: /\b(?:bulletins?|fiches?)(?: de)? (?:paie|paye|salaire)s?\b|\bbulletins?\b/,
    ahead: false,
    pages: [["Bulletins de paie", "/rh/bulletins", "team.sensitive"]],
  },
  {
    words: /\b(?:(?<!masse )salaires?|pa(?:ie|ye)s?)\b/,
    ahead: false,
    pages: [
      ["Bulletins de paie", "/rh/bulletins", "team.sensitive"],
      ["Fin de mois", "/rh/fin-de-mois", "team.sensitive"],
    ],
  },
  {
    words: /\bheures?(?: sup\w*)?\b/,
    ahead: false,
    pages: [["Fin de mois", "/rh/fin-de-mois", "team.sensitive"]],
  },
  { words: /\bfin de mois\b/, ahead: false, pages: [["Fin de mois", "/rh/fin-de-mois", "team.sensitive"]] },
  {
    words: /\b(?:acomptes?|avances?(?: sur salaires?)?)\b/,
    ahead: false,
    pages: [["Acomptes", "/rh/acomptes", "team.sensitive"]],
  },
  {
    words: /\b(?:navigos?|transports?)\b/,
    ahead: false,
    pages: [["Navigo et transports", "/rh/transports", "team.view"]],
  },
];

/** « Bulletins de décembre », « congés janvier » : la page RH ouverte sur ce mois-là, au lieu du mois en cours. */
function monthlyGroup(phrase: string, today: string, can: (permission: string) => boolean): SearchGroup | null {
  const m = MENSUELLES.find((x) => x.words.test(phrase));
  if (!m) return null;
  const rest = phrase
    .replace(m.words, " ")
    .replace(/(^|[^a-z])(?:[cdjlmnst]|qu)'/g, "$1 ")
    .split(/\s+/)
    .map((w) => w.replace(/[?!.,;:]+$/, ""))
    .filter((w) => w && !isLinkWord(w));
  const p = typedPeriod(rest.join(" "), today, m.ahead);
  if (p?.kind !== "mois") return null;
  const month = p.from.slice(0, 7);
  const items = m.pages
    .filter(([, , permission]) => can(permission))
    .map(([title, path]) => ({
      id: `periode:${path}`,
      title,
      detail: "RH & Planning › RH",
      href: `${path}?mois=${month}`,
    }));
  return items.length
    ? { key: "jour", label: upper(inFrench(p.from, { month: "long", year: "numeric" })), items }
    : null;
}

/** « Du 1er au 15 décembre », « ce week-end », « 1er trimestre » : premier et dernier jour, ou null (C08-270). */
function typedSpan(phrase: string, today: string, ahead: boolean): { from: string; to: string } | null {
  const range = /\bdu (\d{1,2}(?:er)?)( .+?|[/.-].+?)? au (\d.*?)[?!.\s]*$/.exec(phrase);
  if (range) {
    const [, day, rest, end] = range;
    let to = typedDay(end!, today);
    // « Du 1er au 15 décembre » : le mois n'est écrit qu'une fois.
    let from = !to
      ? null
      : rest
        ? typedDay(day + rest, today)
        : `${to.slice(0, 8)}${day!.replace("er", "").padStart(2, "0")}`;
    if (!from || !to || !isCalendarDay(from)) return null;
    if (from > today && !ahead && !/20\d{2}/.test(phrase)) {
      from = `${Number(from.slice(0, 4)) - 1}${from.slice(4)}`;
      to = `${Number(to.slice(0, 4)) - 1}${to.slice(4)}`;
    }
    return isCalendarDay(from) && isCalendarDay(to) && from <= to && to <= addDaysIso(from, 365) ? { from, to } : null;
  }
  const weekend = /\bweek[- ]?ends?(?: (derniere?|passee?|prochaine?))?[?!.\s]*$/.exec(phrase);
  if (weekend) {
    const saturday = addDaysIso(mondayOf(today), 5);
    const begun = saturday <= today;
    const side = weekend[1];
    const step = side?.startsWith("prochain")
      ? begun
        ? 7
        : 0
      : // « Ventes ce week-end », le lundi : celui qui vient de finir, l'autre n'a encore rien vendu (C08-280).
        side || (!begun && !ahead)
        ? -7
        : 0;
    const from = addDaysIso(saturday, step);
    return { from, to: addDaysIso(from, 1) };
  }
  const quarter =
    /\b(?:(1er|premier|2e|2eme|deuxieme|second|3e|3eme|troisieme|4e|4eme|quatrieme|dernier) )?trimestre(?: (dernier|passe|en cours))?(?: (20\d{2}))?[?!.\s]*$/.exec(
      phrase,
    );
  if (!quarter) return null;
  const [, rank, side, year] = quarter;
  const y = Number(today.slice(0, 4));
  const current = y * 4 + Math.floor((Number(today.slice(5, 7)) - 1) / 3);
  const n = rank ? ["1p", "2ds", "3t", "4q"].findIndex((k) => k.includes(rank[0]!) && rank !== "dernier") : -1;
  if (year && n < 0) return null;
  const index =
    n >= 0
      ? year
        ? Number(year) * 4 + n
        : y * 4 + n - (y * 4 + n > current ? 4 : 0)
      : current - (rank === "dernier" || side === "dernier" || side === "passe" ? 1 : 0);
  const first = (i: number) => `${Math.floor(i / 4)}-${String((i % 4) * 3 + 1).padStart(2, "0")}-01`;
  return { from: first(index), to: addDaysIso(first(index + 1), -1) };
}

/** Ventes, planning, relevés ou réservations de plusieurs jours ; seulement si la phrase nomme l'un d'eux. */
function spanGroup(phrase: string, today: string, can: (permission: string) => boolean): SearchGroup | null {
  const [sales, planning, readings, bookings] = [SALES, PLANNING, READINGS, BOOKINGS].map((r) => r.test(phrase));
  if (!sales && !planning && !readings && !bookings) return null;
  const span = typedSpan(phrase, today, !!planning || !!bookings);
  if (!span) return null;
  const { from, to } = span;
  const begun = from <= today;
  const until = to > today ? today : to;
  const oneWeek = mondayOf(from) === mondayOf(to);
  const items: SearchGroup["items"] = [];
  const add = (title: string, detail: string, href: string) =>
    items.push({ id: `periode:${href}`, title, detail, href });
  if (sales && begun && can("finance.view") && can("sales.view"))
    add("Ventes et résultat", "Finance", `/finance/mon-argent?from=${from}&to=${until}`);
  if (planning && can("team.view") && (oneWeek || from.slice(0, 7) === to.slice(0, 7)))
    add(
      "Planning",
      "RH & Planning",
      oneWeek ? `/planning?semaine=${mondayOf(from)}` : `/planning?vue=mois&mois=${from.slice(0, 7)}`,
    );
  if (readings && begun && can("haccp.view"))
    add("Relevés de température", "HACCP", `/haccp/historique?from=${from}&to=${until}`);
  // La page des réservations se lit jour par jour : un lien par jour du week-end, pas davantage.
  if (bookings && to <= addDaysIso(from, 1) && can("reservations.view"))
    for (const d of [from, to].filter((d) => d >= today))
      add(
        `Réservations du ${inFrench(d, { weekday: "long", day: "numeric", month: "long" }).replace(/ 1 /, " 1er ")}`,
        "Marketing",
        `/reservations-google?j=${d}#jour-${d}`,
      );
  const label = `Du ${inFrench(from, { day: "numeric", month: "long" })} au ${inFrench(to, { day: "numeric", month: "long", year: "numeric" })}`;
  return items.length ? { key: "jour", label, items } : null;
}

/**
 * « Ventes semaine dernière », « planning samedi », « températures de décembre » ouvrent la page sur la bonne période
 * (tour 29) : avant, elles ouvraient la page du jour, sans dire que la période était ignorée. Null dès que la phrase nomme
 * autre chose (« facture Metro décembre ») ou une page que la personne ne peut pas ouvrir.
 */
export function periodGroup(phrase: string, today: string, can: (permission: string) => boolean): SearchGroup | null {
  const monthly = monthlyGroup(sansPronom(sansAccent(phrase)), today, can);
  if (monthly) return monthly;
  const span = spanGroup(sansPronom(sansAccent(phrase)), today, can);
  if (span) return span;
  const words = sansPronom(sansAccent(phrase))
    .replace(/(?<![a-z])([cdjlmnst]|qu)'/g, "$1 ")
    .split(/\s+/)
    .map((w) => w.replace(/[?!.,;:]+$/, ""))
    .filter((w) => w && !isLinkWord(w) && !/^(?:matin|midi|soir)$/.test(w));
  const subjects = [SALES, PLANNING, CLOCK, READINGS, BOOKINGS].filter((r) => words.some((w) => r.test(w)));
  const rest = words.filter((w) => !subjects.some((r) => r.test(w)));
  const ahead = subjects.length ? subjects.includes(PLANNING) || subjects.includes(BOOKINGS) : null;
  const p =
    !rest.length && CE_JOUR.test(sansAccent(phrase))
      ? { kind: "jour" as const, from: today, to: today }
      : (typedPeriod(rest.join(" "), today, ahead) ??
        (ahead === null
          ? null
          : namedPeriod(
              rest.join(" "),
              phrase,
              today,
              subjects.includes(BOOKINGS) ? "prochain" : ahead ? "proche" : "passe",
            )));
  if (!p) return null;
  const begun = p.from <= today;
  // La période en cours s'arrête aujourd'hui : le reste n'a encore ni ventes ni relevés.
  const until = p.to > today && begun ? today : p.to;
  if (p.kind === "jour") {
    const day = dayGroup(p.from, today, can, phrase);
    return day?.weak ? null : day;
  }
  const planning =
    p.kind === "semaine"
      ? `/planning?semaine=${p.from}`
      : p.kind === "mois"
        ? `/planning?vue=mois&mois=${p.from.slice(0, 7)}`
        : null;
  const links = [
    {
      title: "Ventes et résultat",
      detail: "Finance",
      href: `/finance/mon-argent?from=${p.from}&to=${until}`,
      ok: begun && can("finance.view") && can("sales.view"),
      words: SALES,
    },
    {
      title: "Planning",
      detail: "RH & Planning",
      href: planning ?? "",
      ok: !!planning && can("team.view"),
      words: PLANNING,
    },
    {
      title: "Relevés de température",
      detail: "HACCP",
      href: `/haccp/historique?from=${p.from}&to=${until}`,
      ok: begun && p.kind !== "annee" && can("haccp.view"),
      words: READINGS,
    },
    {
      title: "Heures pointées de la semaine",
      detail: "RH & Planning",
      href: `/pointeuse/semaine?d=${p.from}`,
      ok: begun && p.kind === "semaine" && subjects.includes(CLOCK) && can("clock.view") && can("team.view"),
      words: CLOCK,
    },
  ].filter((l) => l.ok);
  const cited = links.filter((l) => subjects.includes(l.words));
  if (subjects.length && !cited.length) return null;
  const items = [...cited, ...links.filter((l) => !cited.includes(l))].map(({ title, detail, href }) => ({
    id: `periode:${href}`,
    title,
    detail,
    href,
  }));
  const label =
    p.kind === "semaine"
      ? `Semaine du ${inFrench(p.from, { day: "numeric", month: "long" })} au ${inFrench(p.to, { day: "numeric", month: "long", year: "numeric" })}`
      : p.kind === "mois"
        ? upper(inFrench(p.from, { month: "long", year: "numeric" }))
        : `Année ${p.from.slice(0, 4)}`;
  return items.length ? { key: "jour", label, items } : null;
}
