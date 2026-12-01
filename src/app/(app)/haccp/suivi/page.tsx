import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { dailyStatus, haccpDailyGrid } from "@/lib/services/haccp-daily";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "../ui";

export const metadata: Metadata = { title: "Suivi HACCP par jour" };

const shift = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const head = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`);
  return { wd: new Intl.DateTimeFormat("fr-FR", { weekday: "short", timeZone: "UTC" }).format(d).replace(".", ""), dm: new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" }).format(d).replace(".", "") };
};
const tone = {
  complet: "bg-success/15 text-success", partiel: "bg-warning/15 text-warning", rien: "bg-danger/15 text-danger",
  info: "bg-surface-2 text-fg", ferme: "bg-surface-2 text-muted",
} as const;

export default async function HaccpDailyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const fin = typeof sp.fin === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.fin) ? sp.fin : undefined;
  const grid = est ? await haccpDailyGrid(s.ctx, est.id, { days: 7, endDay: fin }) : null;
  const last = grid?.days.at(-1);
  const link = (d: string) => `/haccp/suivi?e=${est?.id}&fin=${d}`;
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Suivi par jour"
        description="Ce qui a été fait sur ce qui était prévu, jour par jour, calculé à partir des enregistrements et de votre paramétrage. Les jours sans personne au planning sont marqués fermés."
        actions={<EstablishmentPicker action="/haccp/suivi" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est || !grid ? <EmptyState title="Aucun établissement accessible" /> : (
        <Card>
          <div className="mb-3 flex items-center justify-between gap-2">
            <Link href={link(shift(grid.days[0]!.day, -1))} aria-label="7 jours précédents" className="inline-flex h-11 w-11 items-center justify-center rounded-[10px] border border-border hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg"><ChevronLeft className="h-5 w-5" aria-hidden /></Link>
            <p className="text-sm text-muted">Du {grid.days[0]!.day.split("-").reverse().join("/")} au {last!.day.split("-").reverse().join("/")}</p>
            {last!.today ? <span className="h-11 w-11" aria-hidden /> : <Link href={link(shift(last!.day, 7))} aria-label="7 jours suivants" className="inline-flex h-11 w-11 items-center justify-center rounded-[10px] border border-border hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg"><ChevronRight className="h-5 w-5" aria-hidden /></Link>}
          </div>
          <div className="overflow-x-auto [direction:rtl]">
            <table className="w-full min-w-[640px] border-separate border-spacing-1 text-sm [direction:ltr]">
              <thead>
                <tr>
                  <th className="sticky left-0 z-[1] bg-surface text-left text-xs font-semibold text-muted">Module</th>
                  {grid.days.map((d) => { const h = head(d.day); return (
                    <th key={d.day} className={`rounded-lg px-1 py-1 text-center text-xs font-semibold ${d.today ? "bg-accent-soft text-fg" : "text-muted"}`}>
                      <span className="block uppercase">{h.wd}</span><span className="block">{h.dm}</span>
                    </th>); })}
                </tr>
              </thead>
              <tbody>
                {grid.rows.map((r) => (
                  <tr key={r.module}>
                    <th scope="row" className="sticky left-0 z-[1] bg-surface pr-2 text-left font-medium max-sm:text-[13px]"><Link href={r.href} className="hover:underline">{r.label}</Link></th>
                    {r.cells.map((c, i) => {
                      const d = grid.days[i]!, st = dailyStatus(c, d.open);
                      return (
                        <td key={d.day} className={`h-12 rounded-lg text-center font-semibold tabular-nums ${tone[st]}`}
                          title={st === "ferme" ? "Fermé (personne au planning)" : c.expected ? `${c.done} fait(s) sur ${c.expected} prévu(s)` : `${c.done} enregistrement(s)`}>
                          {st === "ferme" ? <span className="text-xs font-normal">fermé</span> : c.expected ? `${c.done}/${c.expected}` : c.done}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[11px] text-muted">Vert : tout est fait · orange : en partie · rouge : rien de fait. Les relevés sont comptés jusqu&apos;au nombre prévu par équipement ; huiles et étiquettes : nombre d&apos;enregistrements (aucun objectif paramétré).</p>
        </Card>
      )}
    </>
  );
}
