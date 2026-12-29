/** Onglet « Contrats » : ce que les blocs de la page lisent, et la façon dont un contrat se présente. */
import { type ReactNode } from "react";
import { Money, formatEUR } from "@/lib/finance";
import type { AccessContext } from "@/lib/auth/permissions";
import { END_REASONS, endReasonsFor } from "@/lib/services/team/team-contrats";
import { gearToReturn } from "@/lib/services/administratif/administratif-rendus";
import { leftAfterExit } from "@/lib/services/team/team-depart";
import { contractKindLabel, endAfterAmendments, type contractChains } from "@/lib/team/hr";
import { periodOf, listCoverages, listTransport } from "@/lib/services/team/employee-file";
import { renewedTrialEnds, trialExtension } from "@/lib/services/team/trial-renewals";
import { dpaeOverview, type DpaeOverview } from "@/lib/services/team/dpae";
import { addDays } from "@/lib/team/planning";
import { dismissalProtection } from "@/lib/team/dismissal-protection";
import { employeeAbsences } from "@/lib/services/team/trial-renewals";
import type { schema } from "@/lib/db/pool";
export type Contract = typeof schema.employeeContracts.$inferSelect;
export const day = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : "");
export const MONTHS = [
  "janv.",
  "févr.",
  "mars",
  "avr.",
  "mai",
  "juin",
  "juil.",
  "août",
  "sept.",
  "oct.",
  "nov.",
  "déc.",
];
export const LONG_MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
export const shortDay = (d: string) => {
  const [y, m, dd] = d.split("-").map(Number);
  return `${dd === 1 ? "1er" : dd} ${MONTHS[m! - 1]} ${y}`;
};
export const longDay = (d: string) => {
  const [y, m, dd] = d.split("-").map(Number);
  return `${String(dd).padStart(2, "0")} ${LONG_MONTHS[m! - 1]} ${y}`;
};
export const eur = (v: string | null) => (v ? formatEUR(Money.of(v)) : null);
export const num = (v: string) => String(Number(v)).replace(".", ",");
export const measure = (c: Contract) => (c.timeMeasure === "jours" ? "Jours (forfait)" : "Heures");
export const pay = (c: Contract, canSeePay: boolean) =>
  !canSeePay
    ? "Réservée à la direction, aux RH et à la paie"
    : c.monthlyGross
      ? `${eur(c.monthlyGross)} brut par mois`
      : c.hourlyRateGross
        ? `${eur(c.hourlyRateGross)} brut de l'heure`
        : "Donnée manquante";
export const iconBtn =
  "inline-flex h-8 items-center rounded-full border border-border bg-surface px-3 text-xs font-semibold text-muted shadow-xs hover:border-danger hover:text-danger";

export function contractRows(c: Contract, rootStart: string, canSeePay: boolean): [string, ReactNode][] {
  return [
    ["Type", contractKindLabel(c.kind)],
    ["Poste", c.position],
    [
      "Mesure du temps de travail",
      c.timeMeasure === "jours"
        ? measure(c)
        : c.weeklyHours
          ? `${measure(c)} · ${num(c.weeklyHours)} h par semaine`
          : measure(c),
    ],
    [
      "Rémunération",
      canSeePay && c.kind === "dirigeant" && !c.monthlyGross && !c.hourlyRateGross ? null : pay(c, canSeePay),
    ],
    ["Début du contrat", shortDay(rootStart)],
    ...(c.endDate
      ? [
          [
            "Fin",
            `${shortDay(c.endDate)}${c.endReason === "avenant" ? " · remplacé par l'avenant suivant" : c.endReason ? ` · ${[...endReasonsFor(c.kind), ...END_REASONS].find((r) => r.code === c.endReason)?.label ?? ""}` : ""}`,
          ] as [string, ReactNode],
        ]
      : []),
  ];
}

export interface EntreeContrats {
  ctx: AccessContext;
  employee: { id: string; firstName: string; lastName: string; archivedAt: Date | null; userId: string | null };
  contracts: Contract[];
  current: Contract | null;
  chains: ReturnType<typeof contractChains<Contract>>;
  canManage: boolean;
  /** Audit cyber v0.610 (CY-02) : montants des contrats visibles seulement pour ceux qui lisent la paie. */
  canSeePay: boolean;
  sp: Record<string, string | undefined>;
  today: string;
}

export type DonneesContrats = Awaited<ReturnType<typeof lireContrats>>;

/** Contrats, mutuelles, transports et DPAE du salarié, avec la fenêtre ouverte. */
export async function lireContrats({
  ctx,
  employee: e,
  contracts,
  current,
  chains,
  canManage,
  canSeePay,
  sp,
  today,
}: EntreeContrats) {
  const [coverages, transports, dpaeList] = await Promise.all([
    listCoverages(ctx, e.id),
    listTransport(ctx, e.id),
    Promise.all(chains.map(async ({ root }) => [root.id, await dpaeOverview(ctx, root.id)] as const)),
  ]);
  const dpae = new Map<string, DpaeOverview>(dpaeList);
  const base = `/equipe/${e.id}?onglet=contrats`;
  const rootOf = (c: Contract) => chains.find((ch) => ch.versions.some((v) => v.id === c.id))?.root ?? c;
  const editable = canManage && !e.archivedAt;
  const win = sp.fenetre;
  const detail = win === "detail" ? (contracts.find((c) => c.id === sp.contrat) ?? current) : null;
  const renewedEnd = detail ? (await renewedTrialEnds(ctx.organizationId, [detail])).get(detail.id) : undefined;
  const trialEnd = renewedEnd ?? detail?.trialEndDate;
  const trialLonger =
    detail && trialEnd ? (await trialExtension(ctx.organizationId, detail, trialEnd, today)).longer : null;
  const protectedBy =
    win === "terminer" && canManage && current
      ? dismissalProtection(await employeeAbsences(ctx.organizationId, e.id, addDays(today, -300)), today)
      : null;
  const period = sp.mutuelle === "futur" ? "futur" : sp.mutuelle === "passe" ? "passe" : "en_cours";
  const covShown = coverages.filter((c) => periodOf(c, today) === period);
  const contractLabel = (id: string | null) => {
    const c = contracts.find((x) => x.id === id);
    return c ? `${contractKindLabel(c.kind)} du ${day(rootOf(c).startDate)}` : "Sans contrat précisé";
  };
  const options = chains.map(({ root, versions }) => ({
    id: versions[versions.length - 1]!.id,
    label: `${contractKindLabel(root.kind)} du ${day(root.startDate)}`,
  }));
  // v0.289 : un contrat qui commence plus tard (ex. date de début saisie à demain par erreur) reste visible et corrigeable.
  const upcoming = current
    ? null
    : ([...contracts]
        .filter((c) => c.startDate > today && !contracts.some((x) => x.amendsId === c.id))
        .sort((a, b) => a.startDate.localeCompare(b.startDate))[0] ?? null);
  const shown = current ?? upcoming;
  // Fin réelle : un avenant à venir clôt la version en cours sans terminer le contrat (C02-189).
  const real = shown ? endAfterAmendments(contracts, shown) : null;
  // Dès que la fin est saisie, pas seulement après le départ (tour 186).
  const left = canManage && (shown ? real?.endDate : e.archivedAt) ? await leftAfterExit(ctx, e.id) : null;
  const gear = canManage && !shown && contracts.length ? await gearToReturn(ctx, e.id) : null;
  const isLast = (c: Contract) => !contracts.some((x) => x.amendsId === c.id);
  const target =
    win === "corriger" || win === "supprimer" ? (contracts.find((c) => c.id === sp.contrat) ?? null) : null;
  return {
    ctx,
    e,
    contracts,
    current,
    chains,
    canManage,
    canSeePay,
    sp,
    today,
    transports,
    dpae,
    base,
    rootOf,
    editable,
    win,
    detail,
    renewedEnd,
    trialLonger,
    protectedBy,
    period,
    covShown,
    contractLabel,
    options,
    upcoming,
    shown,
    real,
    left,
    gear,
    isLast,
    target,
  };
}
