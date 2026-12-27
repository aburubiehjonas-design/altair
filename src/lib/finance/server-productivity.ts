import { pluriel } from "@/lib/format/pluriel";
import { D } from "./decimal";
import { Money } from "./money";
import { type DataStatus, type Figure, type Period, type Reliability, weakestStatus } from "./data-status";
import { normalizeLabelKey } from "./sales-metrics-commun";
import { ticketKeyOf, type DetailLineInput } from "./sales-detail";

/**
 * Serveurs de caisse reliés aux salariés et productivité (règle FIN-SALES-010) : le nom du serveur vient du fichier de
 * caisse ; il est relié à une fiche salarié par une association enregistrée, sinon automatiquement quand un seul salarié
 * de l'établissement correspond (prénom + nom, « Prénom N. », ou prénom unique). Le CA par heure travaillée divise le CA HT
 * du serveur par ses heures (validées, pointées, sinon planning publié) dans le même établissement, les jours où la caisse
 * y donne des ventes avec un nom de serveur. Les heures d'un jour sans ces ventes (planning à venir, fichier de caisse pas
 * encore reçu ou sans la colonne « serveur ») faisaient baisser le rythme de chacun (C19-306).
 * Estimation de gestion : jamais une évaluation individuelle officielle.
 */
export interface LinkEmployee {
  id: string;
  establishmentId: string;
  firstName: string;
  lastName: string;
  archived?: boolean;
}
export interface StoredServerLink {
  establishmentId: string;
  serverKey: string;
  employeeId: string | null;
}
export type LinkSource = "manual" | "auto" | "none" | "ambiguous";
export interface ResolvedLink {
  establishmentId: string;
  serverKey: string;
  serverLabel: string;
  employeeId: string | null;
  source: LinkSource;
  candidates: string[];
}

const norm = (s: string) =>
  normalizeLabelKey(s)
    .replace(/[.\s]+/g, " ")
    .trim();

/** Salariés de l'établissement qui correspondent au nom de caisse, du plus sûr au moins sûr (s'arrête au premier niveau non vide). */
export function matchEmployees(serverName: string, employees: readonly LinkEmployee[]): string[] {
  const n = norm(serverName);
  if (!n) return [];
  const active = employees.filter((e) => !e.archived);
  const pool = active.length ? active : employees;
  const levels: ((e: LinkEmployee) => boolean)[] = [
    (e) => norm(`${e.firstName} ${e.lastName}`) === n || norm(`${e.lastName} ${e.firstName}`) === n,
    (e) =>
      !!e.lastName &&
      (norm(`${e.firstName} ${e.lastName.charAt(0)}`) === n || norm(`${e.lastName} ${e.firstName.charAt(0)}`) === n),
    (e) => norm(e.firstName) === n,
  ];
  for (const test of levels) {
    const hit = [...pool, ...employees.filter((e) => !pool.includes(e))].filter(test);
    if (hit.length) return [...new Set(hit.map((e) => e.id))];
  }
  return [];
}

/** Association effective : enregistrée (y compris « pas un salarié »), sinon automatique si un seul salarié correspond. */
export function resolveServerLinks(
  servers: readonly { establishmentId: string; label: string }[],
  stored: readonly StoredServerLink[],
  employees: readonly LinkEmployee[],
): ResolvedLink[] {
  const byKey = new Map(stored.map((l) => [`${l.establishmentId}|${l.serverKey}`, l]));
  return servers.map((s) => {
    const key = normalizeLabelKey(s.label);
    const st = byKey.get(`${s.establishmentId}|${key}`);
    const candidates = matchEmployees(
      s.label,
      employees.filter((e) => e.establishmentId === s.establishmentId),
    );
    if (st)
      return {
        establishmentId: s.establishmentId,
        serverKey: key,
        serverLabel: s.label,
        employeeId: st.employeeId,
        source: "manual" as const,
        candidates,
      };
    if (candidates.length === 1)
      return {
        establishmentId: s.establishmentId,
        serverKey: key,
        serverLabel: s.label,
        employeeId: candidates[0]!,
        source: "auto" as const,
        candidates,
      };
    return {
      establishmentId: s.establishmentId,
      serverKey: key,
      serverLabel: s.label,
      employeeId: null,
      source: candidates.length > 1 ? ("ambiguous" as const) : ("none" as const),
      candidates,
    };
  });
}

export interface WorkedDay {
  establishmentId: string;
  employeeId: string;
  date: string;
  minutes: number;
  method: "validated" | "clock" | "planning";
}

export interface ServerProductivityRow {
  establishmentId: string;
  serverKey: string;
  serverLabel: string;
  employeeId: string | null;
  source: LinkSource;
  candidates: string[];
  rank: number;
  ht: Figure;
  tickets: Figure;
  averageTicketTtc: Figure;
  minutes: Figure;
  htPerHour: Figure;
  ticketsPerHour: Figure;
  hoursMethod: { validated: number; clock: number; planning: number };
}

export function computeServerProductivity(input: {
  period: Period;
  lines: readonly DetailLineInput[];
  links: readonly ResolvedLink[];
  days: readonly WorkedDay[];
  lastSyncAt: string | null;
  isDemo: boolean;
  now?: string;
}): ServerProductivityRow[] {
  const { period } = input;
  const ls = input.lines.filter(
    (x) => x.businessDate >= period.from && x.businessDate <= period.to && x.serverName?.trim(),
  );
  const base = {
    period,
    lastSyncAt: input.lastSyncAt,
    computedAt: input.now ?? new Date().toISOString(),
    isDemo: input.isDemo,
    validation: "not_validated" as const,
  };
  const groups = new Map<string, DetailLineInput[]>();
  for (const x of ls) {
    const k = `${x.establishmentId}|${normalizeLabelKey(x.serverName!)}`;
    const g = groups.get(k);
    if (g) g.push(x);
    else groups.set(k, [x]);
  }
  const soldDays = new Set(ls.map((x) => `${x.establishmentId}|${x.businessDate}`));
  const linkOf = new Map(input.links.map((l) => [`${l.establishmentId}|${l.serverKey}`, l]));
  // Un salarié connu sous deux noms de caisse (« Léa », « Léa M. ») n'a qu'un total d'heures : son rythme se calcule sur
  // toutes ses ventes, sinon chaque nom porterait la totalité des heures pour une partie du chiffre d'affaires.
  const byPerson = new Map<string, { lines: DetailLineInput[]; labels: string[] }>();
  for (const [k, g] of groups) {
    const l = linkOf.get(k);
    if (!l?.employeeId) continue;
    const id = `${l.establishmentId}|${l.employeeId}`;
    const p = byPerson.get(id) ?? { lines: [], labels: [] };
    byPerson.set(id, { lines: p.lines.concat(g), labels: [...p.labels, l.serverLabel] });
  }
  const rows = [...groups.entries()].map(([k, g]) => {
    const [est, key] = [g[0]!.establishmentId, k.slice(k.indexOf("|") + 1)];
    const link = linkOf.get(k) ?? {
      establishmentId: est,
      serverKey: key,
      serverLabel: g[0]!.serverName!.trim(),
      employeeId: null,
      source: "none" as const,
      candidates: [],
    };
    const ht = Money.sum(g.map((x) => Money.of(x.amountHt))),
      ttc = Money.sum(g.map((x) => Money.of(x.amountTtc)));
    const tickets = new Set(g.map(ticketKeyOf)).size;
    const status: DataStatus = weakestStatus(g.map((x) => x.status));
    const worked = link.employeeId
      ? input.days.filter(
          (d) =>
            d.employeeId === link.employeeId &&
            d.establishmentId === est &&
            d.date >= period.from &&
            d.date <= period.to,
        )
      : [];
    const work = worked.filter((d) => soldDays.has(`${est}|${d.date}`));
    const aside = worked.filter((d) => d.minutes > 0 && !soldDays.has(`${est}|${d.date}`));
    const asideMinutes = aside.reduce((a, d) => a + d.minutes, 0);
    const asideDays = new Set(aside.map((d) => d.date)).size;
    const minutes = work.reduce((a, d) => a + d.minutes, 0);
    const hm = { validated: 0, clock: 0, planning: 0 };
    for (const d of work) hm[d.method] += d.minutes;
    const hoursRel: Reliability =
      minutes === 0 ? "none" : hm.planning === 0 ? "high" : hm.planning < minutes ? "medium" : "low";
    const sources = [
      "Ventes importées (colonne « serveur ») ; heures : validées, pointées, sinon planning publié (module Équipe)",
    ];
    const evidence = [...new Set(g.map((x) => `import:${x.batchId}`))];
    const label = link.serverLabel;
    const fig = (
      fk: string,
      fl: string,
      value: string | null,
      unit: Figure["unit"],
      reliability: Reliability,
      formula: string,
      warnings: string[] = [],
      st: DataStatus = status,
    ): Figure => ({
      ...base,
      key: `srv_${k}_${fk}`,
      label: `${fl} — ${label}`,
      value,
      unit,
      status: value === null ? "missing" : st,
      reliability: value === null ? "none" : reliability,
      formula,
      sources,
      evidence,
      warnings,
    });
    const noLink = link.employeeId
      ? []
      : [
          link.source === "ambiguous"
            ? "Plusieurs salariés correspondent à ce nom : choisissez le bon dans l'association."
            : "Nom de caisse non relié à un salarié : heures inconnues.",
        ];
    const noHours =
      link.employeeId && worked.every((d) => d.minutes === 0)
        ? [
            "Aucune heure validée, pointée ni planifiée (semaine publiée) pour ce salarié dans cet établissement sur la période.",
          ]
        : [];
    const hoursWarn =
      hm.planning > 0
        ? [
            `${Math.round((hm.planning * 100) / Math.max(minutes, 1))} % des heures viennent du planning publié (ni validées ni pointées).`,
          ]
        : [];
    const asideWarn = aside.length
      ? [
          `${Math.floor(asideMinutes / 60)} h ${String(asideMinutes % 60).padStart(2, "0")} sur ${pluriel(asideDays, "jour")} sans vente au nom d'un serveur (planning à venir ou fichier de caisse pas encore reçu) : hors de ce calcul.`,
        ]
      : [];
    const perHour = (amount: D) => (minutes > 0 ? amount.times(60).div(minutes) : null);
    const person = link.employeeId ? byPerson.get(`${est}|${link.employeeId}`) : undefined;
    const several = (person?.labels.length ?? 0) > 1;
    const htH = perHour(several ? Money.sum(person!.lines.map((x) => Money.of(x.amountHt))).amount : ht.amount),
      tkH = perHour(new D(several ? new Set(person!.lines.map(ticketKeyOf)).size : tickets));
    const shared = several
      ? [`Même salarié sous plusieurs noms de caisse (${person!.labels.join(", ")}) : rythme calculé sur l'ensemble.`]
      : [];
    const est2: DataStatus = status === "missing" ? "missing" : "estimated";
    return {
      establishmentId: est,
      serverKey: key,
      serverLabel: label,
      employeeId: link.employeeId,
      source: link.source,
      candidates: link.candidates,
      rank: 0,
      hoursMethod: hm,
      ht: fig("ht", "CA HT", ht.toFixed(), "EUR", "high", "Σ montant HT des lignes du serveur"),
      tickets: fig(
        "tickets",
        "Tickets",
        String(tickets),
        "count",
        "high",
        "Tickets distincts ayant au moins une ligne du serveur",
      ),
      averageTicketTtc: fig(
        "avg",
        "Ticket moyen TTC",
        tickets ? ttc.div(tickets).round().toFixed() : null,
        "EUR",
        "high",
        "CA TTC ÷ tickets du serveur",
      ),
      minutes: fig(
        "minutes",
        "Heures travaillées",
        link.employeeId && minutes > 0 ? String(minutes) : null,
        "minutes",
        hoursRel,
        "Σ minutes retenues par jour (validées, sinon pointées, sinon planning publié), même établissement, jours avec des ventes au nom d'un serveur",
        [...noLink, ...noHours, ...hoursWarn, ...asideWarn],
        "real_unvalidated",
      ),
      htPerHour: fig(
        "ht_h",
        "CA HT par heure travaillée",
        htH ? Money.of(htH).round().toFixed() : null,
        "EUR",
        hoursRel,
        "CA HT du serveur × 60 ÷ minutes travaillées, arrondi au centime",
        [
          ...noLink,
          ...noHours,
          ...hoursWarn,
          ...asideWarn,
          ...shared,
          "Estimation de gestion : dépend du poste (salle, bar, comptoir) et des tickets partagés.",
        ],
        est2,
      ),
      ticketsPerHour: fig(
        "tk_h",
        "Tickets par heure",
        tkH ? tkH.toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2) : null,
        "count",
        hoursRel,
        "Tickets × 60 ÷ minutes travaillées",
        [...noLink, ...noHours, ...hoursWarn, ...asideWarn, ...shared],
        est2,
      ),
    };
  });
  rows.sort((a, b) => {
    const x = a.htPerHour.value,
      y = b.htPerHour.value;
    if (x && y) return Money.of(y).compare(Money.of(x));
    if (x) return -1;
    if (y) return 1;
    return Money.of(b.ht.value!).compare(Money.of(a.ht.value!));
  });
  let r = 0;
  for (const row of rows) row.rank = row.htPerHour.value ? ++r : 0;
  return rows;
}
