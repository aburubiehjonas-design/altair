import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { VERDICT_LABEL, scenarioKindLabel, scenarioStatusLabel } from "@/lib/investments/rules";
import { listScenarios } from "@/lib/services/finance/investments";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { STATUS_TONE, VERDICT_TONE, eur, fr } from "./ui";

export const metadata: Metadata = { title: "Investissements" };

export default async function InvestmentsPage() {
  const s = await requirePage("investments.view");
  const manage = hasPermission(s.ctx, "investments.manage");
  const rows = await listScenarios(s.ctx);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Investissements"
        title="Simulations d'investissement"
        description="Rachat d'un fonds ou de parts, travaux, ouverture : besoin de financement, mensualité, couverture de la dette par l'EBE et prix rapporté à l'EBE. Des estimations pour préparer le rendez-vous avec la banque et l'expert-comptable."
        actions={
          manage ? (
            <Link
              href="/investissements/nouveau"
              className="inline-flex h-11 items-center gap-1.5 rounded-btn bg-accent font-semibold text-white shadow-accent hover:bg-accent-strong px-4 text-sm lg:h-10"
            >
              <Plus className="h-4 w-4" aria-hidden />
              Nouvelle simulation
            </Link>
          ) : undefined
        }
      />
      {rows.length === 0 ? (
        <EmptyState
          title="Aucune simulation"
          action={
            manage ? (
              <Link href="/investissements/nouveau" className="text-sm text-accent hover:underline">
                Créer une simulation
              </Link>
            ) : undefined
          }
        >
          Un rachat se juge sur une question : l&apos;EBE de l&apos;affaire suffit-il à rembourser l&apos;emprunt et à
          vous rémunérer ? Saisissez les chiffres du cédant pour le savoir, puis comparez des variantes.
        </EmptyState>
      ) : (
        <>
          <ul className="space-y-3 lg:hidden">
            {rows.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/investissements/${r.id}`}
                  className="lift block rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs"
                  data-scenario={r.name}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="font-medium">{r.name}</span>
                    <Badge tone={VERDICT_TONE[r.sim.verdict]}>{VERDICT_LABEL[r.sim.verdict]}</Badge>
                  </span>
                  <span className="mt-1 block text-xs text-muted">
                    {scenarioKindLabel(r.kind)} · {scenarioStatusLabel(r.status)}
                    {r.establishmentName ? ` · ${r.establishmentName}` : ""}
                  </span>
                  <span className="mt-2 grid grid-cols-3 gap-2 text-xs">
                    <span>
                      <span className="block text-muted">Besoin</span>
                      <span className="num">{eur(r.sim.needs)}</span>
                    </span>
                    <span>
                      <span className="block text-muted">Mensualité</span>
                      <span className="num">{eur(r.sim.monthly)}</span>
                    </span>
                    <span>
                      <span className="block text-muted">Couverture</span>
                      <span className="num">{fr(r.sim.dscr)}</span>
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <Card className="hidden overflow-x-auto p-0 lg:block">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Simulation</th>
                  <th>Statut</th>
                  <th className="text-right">Besoin</th>
                  <th className="text-right">Apport</th>
                  <th className="text-right">Emprunt</th>
                  <th className="text-right">Mensualité</th>
                  <th className="text-right">EBE retraité</th>
                  <th className="text-right">Prix / EBE</th>
                  <th className="text-right">Couverture</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/investissements/${r.id}`} className="font-medium hover:underline">
                        {r.name}
                      </Link>
                      <span className="block text-xs text-muted">
                        {scenarioKindLabel(r.kind)}
                        {r.establishmentName ? ` · ${r.establishmentName}` : ""}
                      </span>
                    </td>
                    <td>
                      <Badge tone={STATUS_TONE[r.status] ?? "neutral"}>{scenarioStatusLabel(r.status)}</Badge>
                    </td>
                    <td className="num text-right">{eur(r.sim.needs)}</td>
                    <td className="num text-right">{eur(r.sim.equity)}</td>
                    <td className="num text-right">{eur(r.sim.loan)}</td>
                    <td className="num text-right">{eur(r.sim.monthly)}</td>
                    <td className="num text-right">{eur(r.sim.adjustedEbe)}</td>
                    <td className="num text-right">{fr(r.sim.multiple, " ×")}</td>
                    <td className="num text-right font-semibold">{fr(r.sim.dscr)}</td>
                    <td>
                      <Badge tone={VERDICT_TONE[r.sim.verdict]}>{VERDICT_LABEL[r.sim.verdict]}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </>
  );
}
