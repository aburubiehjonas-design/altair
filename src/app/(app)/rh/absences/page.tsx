import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { absencesOfMonth } from "@/lib/services/team/rh-overview";
import { absenceLabel } from "@/lib/team/planning";
import { gridStyle } from "@/lib/team/planning-month-pdf";
import { frShort, monthShort, nextMonth } from "@/lib/team/rh";
import { todayParis } from "@/lib/web/scope";
import { Card, CardTitle, EmptyState, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";

export const metadata: Metadata = { title: "RH · Absences" };

/** Demi-journées → « 2 », « 0,5 ». */
const d = (half: number) => String(half / 2).replace(".", ",");

/** RH › Absences (v0.295) : demandes en attente et absences du mois par salarié et par type (repris du planning). */
export default async function RhAbsencesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const today = todayParis();
  const month =
    typeof sp.mois === "string" && /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(sp.mois) ? sp.mois : today.slice(0, 7);
  const { lines, kinds, pending } = await absencesOfMonth(s.ctx, est.id, month);
  const nav = (m: string, label: string) => (
    <Link
      href={`/rh/absences?e=${est.id}&mois=${m}`}
      scroll={false}
      className="rounded-full border border-border px-3 py-1 text-xs font-semibold hover:bg-surface-2"
    >
      {label}
    </Link>
  );
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="absences"
      title="Absences"
      description="Demandes d'absence à traiter et absences du mois, par salarié et par type, reprises du planning."
    >
      {pending.length > 0 && (
        <Card className="mb-4" data-absence-requests>
          <CardTitle>Demandes à traiter</CardTitle>
          <ul className="divide-y divide-border text-sm">
            {pending.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <b>{r.name}</b> · {absenceLabel(r.kind)} · du {frShort(r.startDate)} au {frShort(r.endDate)}
                </span>
                <Link
                  href="/equipe/demandes"
                  className="rounded-full border border-border px-3 py-1 text-xs font-semibold hover:bg-surface-2"
                >
                  Traiter
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card>
        <div className="mb-3 flex items-center gap-2">
          {nav(nextMonth(month, -1), "←")}
          <span className="text-sm font-semibold capitalize" data-absence-month>
            {monthShort(month)} {month.slice(0, 4)}
          </span>
          {nav(nextMonth(month), "→")}
        </div>
        {!lines.length ? (
          <p className="text-sm text-muted">Aucune absence posée ce mois-ci (hors repos hebdomadaire).</p>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass} data-absence-table>
              <thead>
                <tr>
                  <th>Salarié</th>
                  {kinds.map((k) => (
                    <th key={k} className="!text-right" title={absenceLabel(k)}>
                      {gridStyle(k).code}
                    </th>
                  ))}
                  <th className="!text-right">Total (j)</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id} data-absence-row={l.name}>
                    <td>
                      <Link href={`/equipe/${l.id}?onglet=conges`} className="font-medium hover:underline">
                        {l.name}
                      </Link>
                    </td>
                    {kinds.map((k) => (
                      <td key={k} className="num text-right">
                        {l.byKind[k] ? d(l.byKind[k]!) : ""}
                      </td>
                    ))}
                    <td className="num text-right font-semibold">{d(l.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {kinds.length > 0 && (
          <p className="mt-3 text-xs text-muted">
            {kinds.map((k) => `${gridStyle(k).code} = ${absenceLabel(k)}`).join(" · ")}. En jours (demi-journée = 0,5).
          </p>
        )}
      </Card>
    </RhShell>
  );
}
