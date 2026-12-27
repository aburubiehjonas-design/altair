import { PhoneTable } from "@/components/ui/phone-table";
import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import type { Metadata } from "next";
import Link from "next/link";
import { Download } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { SHARE_DURATIONS } from "@/lib/services/compliance/compliance-share";
import { listRhShares, rhInspectionCheck } from "@/lib/services/team/rh-inspection";
import {
  PACK_INSPECTORS,
  PACK_PIECES,
  PIECE_STATUS_LABEL,
  addMonths,
  isPackInspector,
  type PieceStatus,
} from "@/lib/team/inspection-pack";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { RevokeRhShare, RhShareForm } from "./share-form";

export const metadata: Metadata = { title: "RH · Contrôle URSSAF" };

const PERIODS = [
  { n: 1, label: "Ce mois" },
  { n: 3, label: "3 mois" },
  { n: 6, label: "6 mois" },
  { n: 12, label: "12 mois" },
] as const;
const DURATION: Record<number, string> = { 1: "1 h", 4: "4 h", 24: "24 h", 72: "3 jours" };
const STATE = { actif: "Actif", expire: "Expiré", revoque: "Coupé", sans_auteur: "Ne s'ouvre plus" } as const;
const pill =
  "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation lg:h-8";
const DOT: Record<PieceStatus, string> = {
  ok: "bg-ok",
  alerte: "bg-wait-3",
  manquant: "bg-ko-bright",
  reserve: "bg-stone",
  na: "bg-transparent border border-border",
};
const DT = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
const dt = (d: Date) => DT.format(d);

/**
 * RH › Contrôle URSSAF (v0.394, lot RH D, demande de Jonas du 13/12/2026) : choisir l'organisme et la période, puis un bouton
 * pour le dossier complet (ZIP) et un pour le lien en lecture seule + QR code. Ce qui manque est listé, avec le lien pour corriger.
 */
export default async function RhControlePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const manage = hasPermission(s.ctx, "team.manage");
  const inspector = isPackInspector(sp.org) ? sp.org : "urssaf";
  const n = PERIODS.find((p) => String(p.n) === sp.p)?.n ?? 3;
  const to = todayParis().slice(0, 7),
    from = addMonths(to, -(n - 1));
  const c = await rhInspectionCheck(s.ctx, est.id, { from, to }, undefined, undefined, inspector);
  const shares = manage ? await listRhShares(s.ctx, est.id) : [];
  const href = (o: string, p: number) => `/rh/controle?e=${est.id}&org=${o}&p=${p}`;
  const zip = `/rh/controle/dossier?e=${est.id}&org=${inspector}&du=${from}&au=${to}`;
  const pieces = PACK_PIECES.filter((p) => p.code !== "visite" || inspector === "inspection_travail");
  // « À faire » regroupé par pièce : une ligne par pièce, un bouton par salarié.
  const groups = pieces
    .flatMap((p) => {
      const list = c.gaps.filter((g) => g.code === p.code);
      return list.length
        ? [
            {
              piece: p,
              list,
              worst: list.some((g) => g.status === "manquant") ? ("manquant" as const) : ("alerte" as const),
            },
          ]
        : [];
    })
    .sort((a, b) => (a.worst === b.worst ? 0 : a.worst === "manquant" ? -1 : 1));
  const fix = (code: string, id: string) =>
    code === "planning"
      ? (lienOuvrable(s.ctx, `/planning/signatures?e=${est.id}`) ?? `/planning?e=${est.id}`)
      : code === "presence"
        ? `/rh/presence?e=${est.id}`
        : `/equipe/${id}${code === "dpae" || code === "contrat" ? "?onglet=contrats" : ""}`;

  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="controle"
      title="Contrôle URSSAF"
      description="Le dossier du personnel prêt pour un contrôle."
    >
      <div className="mb-4 flex flex-wrap gap-2" data-controle-toolbar>
        {PACK_INSPECTORS.map((o) => (
          <Link
            key={o.code}
            href={href(o.code, n)}
            aria-current={o.code === inspector ? "true" : undefined}
            className={cn(
              pill,
              o.code === inspector
                ? "border-accent/40 bg-accent-soft font-semibold text-accent"
                : "border-border bg-surface font-medium text-muted hover:bg-surface-2 hover:text-fg",
            )}
          >
            {o.label}
          </Link>
        ))}
        <span className="mx-1 hidden w-px bg-border sm:block" aria-hidden />
        {PERIODS.map((p) => (
          <Link
            key={p.n}
            href={href(inspector, p.n)}
            aria-current={p.n === n ? "true" : undefined}
            className={cn(
              pill,
              p.n === n
                ? "border-accent/40 bg-accent-soft font-semibold text-accent"
                : "border-border bg-surface font-medium text-muted hover:bg-surface-2 hover:text-fg",
            )}
          >
            {p.label}
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-5">
          <Card data-controle-summary>
            <div className="flex flex-wrap items-center gap-4">
              <div
                className={cn(
                  "grid h-20 w-20 shrink-0 place-items-center rounded-full text-2xl font-bold text-white",
                  c.summary.missing
                    ? "bg-ko-bright"
                    : c.summary.toCheck
                      ? "bg-wait-3"
                      : c.summary.employees
                        ? "bg-ok"
                        : "bg-stone",
                )}
                data-pct
              >
                {c.summary.employees ? `${c.summary.pct}%` : "—"}
              </div>
              <div className="min-w-0 flex-1 text-sm">
                <p className="text-base font-semibold">
                  {c.summary.missing
                    ? `${c.summary.missing} pièce${c.summary.missing > 1 ? "s" : ""} manquante${c.summary.missing > 1 ? "s" : ""}`
                    : c.summary.toCheck
                      ? "Presque prêt"
                      : c.summary.employees
                        ? "Dossier prêt"
                        : "Aucun salarié sur la période"}
                </p>
                <p className="text-muted">
                  {c.summary.employees} salarié{c.summary.employees > 1 ? "s" : ""} · {c.summary.ready}/
                  {c.summary.total} pièces prêtes{c.summary.toCheck ? ` · ${c.summary.toCheck} à vérifier` : ""}
                </p>
              </div>
              {manage && (
                <a
                  href={zip}
                  className="inline-flex h-12 items-center gap-2 rounded-xl bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong"
                  data-controle-zip
                >
                  <Download className="h-4 w-4" aria-hidden />
                  Télécharger le dossier
                </a>
              )}
            </div>
          </Card>

          <Card data-controle-gaps>
            <CardTitle>À faire</CardTitle>
            {!groups.length ? (
              <p className="text-sm text-muted">Rien à faire.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {groups.map((g) => (
                  <li key={g.piece.code} className="py-3" data-gap={g.piece.code}>
                    <p className="flex items-center gap-2 font-semibold">
                      <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", DOT[g.worst])} />
                      {g.piece.label}
                      <span className="whitespace-nowrap font-normal text-muted">· {g.list.length}</span>
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {g.list.map((x) => (
                        <Link
                          key={x.employeeId}
                          href={fix(x.code, x.employeeId)}
                          title={x.detail}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-xs font-semibold hover:border-accent"
                        >
                          <span className={cn("h-2 w-2 rounded-full", DOT[x.status])} />
                          {x.name}
                        </Link>
                      ))}
                    </div>
                    {new Set(g.list.map((x) => x.detail)).size === 1 && (
                      <p className="mt-1.5 text-xs text-muted">{g.list[0]!.detail}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card data-controle-table>
            <CardTitle>Par salarié</CardTitle>
            {!c.rows.length ? (
              <p className="text-sm text-muted">Aucun salarié sur la période.</p>
            ) : (
              <div className="overflow-x-auto">
                <PhoneTable compact className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted">
                      <th className="py-2 pr-3 font-medium">Salarié</th>
                      {pieces.map((p) => (
                        <th key={p.code} className="px-1 py-2 text-center font-medium">
                          {p.short}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {c.rows.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2 pr-3">
                          <Link href={`/equipe/${r.id}`} className="font-medium hover:underline">
                            {r.name}
                          </Link>
                          <span className="block text-xs text-muted">{r.position}</span>
                        </td>
                        {pieces.map((p) => {
                          const x = r.pieces.find((y) => y.code === p.code)!;
                          return (
                            <td key={p.code} className="px-1 py-2 text-center">
                              <span
                                title={`${PIECE_STATUS_LABEL[x.status]} : ${x.detail}`}
                                className={cn("inline-block h-3.5 w-3.5 rounded-full", DOT[x.status])}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </PhoneTable>
              </div>
            )}
          </Card>
        </div>

        {manage && (
          <div className="space-y-5">
            <Card>
              <CardTitle>Lien pour le contrôleur</CardTitle>
              <RhShareForm
                establishmentId={est.id}
                inspector={inspector}
                from={from}
                to={to}
                durations={SHARE_DURATIONS.map((h) => ({ hours: h, label: DURATION[h]! }))}
              />
            </Card>
            {shares.length > 0 && (
              <Card>
                <CardTitle>Liens donnés</CardTitle>
                <ul className="divide-y divide-border text-sm">
                  {shares.map((x) => (
                    <li
                      key={x.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                      data-share={x.state}
                    >
                      <span className="min-w-0">
                        <span className="font-medium">
                          {x.inspectorLabel}
                          {x.label ? ` · ${x.label}` : ""}
                        </span>
                        <span className="block text-xs text-muted">
                          Jusqu&apos;au {dt(x.expiresAt)} · {x.accessCount} ouverture{x.accessCount > 1 ? "s" : ""}
                        </span>
                        {x.state === "sans_auteur" && (
                          <span className="block text-xs font-semibold text-danger">
                            {x.createdByName} n&apos;a plus les droits sur ce dossier&nbsp;: donnez un nouvel accès.
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-2">
                        <Badge
                          tone={x.state === "actif" ? "success" : x.state === "sans_auteur" ? "danger" : "neutral"}
                        >
                          {STATE[x.state]}
                        </Badge>
                        {(x.state === "actif" || x.state === "sans_auteur") && (
                          <RevokeRhShare establishmentId={est.id} id={x.id} />
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        )}
      </div>
      <p className="mt-6 text-xs text-muted">
        Liste ALTAIR à valider par un professionnel. Jamais transmis : bulletins, n° de sécurité sociale, IBAN, fichiers
        de santé, « À faire ».
      </p>
    </RhShell>
  );
}
