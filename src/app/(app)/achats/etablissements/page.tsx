import { pourquoiManque } from "@/lib/help/manques";
import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import { COMPARISON_KPIS, type ComparisonKpi } from "@/lib/purchasing/establishment-ranking";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import Link from "next/link";
import { Mail, MailCheck, Trophy, TriangleAlert } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { hasPermission } from "@/lib/auth/permissions";
import { formatEUR, type Figure, type Period } from "@/lib/finance";
import { lastMonth, lastWeek, monthOf, periodLabel } from "@/lib/reports/period";
import { compareEstablishments, digestEmailEnabled } from "@/lib/services/account/establishment-comparison";
import { todayParis } from "@/lib/web/scope";
import { formatFigure } from "@/components/finance/figure";
import { Card, EmptyState, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { toggleDigestAction } from "./actions";

export const metadata: Metadata = { title: "Comparer les établissements" };

const PERIODS = [
  { code: "semaine", label: "Semaine passée", of: (t: string) => lastWeek(t) },
  { code: "mois", label: "Ce mois", of: (t: string) => ({ from: monthOf(t).from, to: t }) },
  { code: "mois-precedent", label: "Mois passé", of: (t: string) => lastMonth(t) },
] as const;

const day = (d: string) => d.split("-").reverse().join("/").slice(0, 5);
const tip = (f: Figure) => [f.formula, ...f.warnings].filter(Boolean).join(" · ");

/** Une cellule : valeur ou « Donnée manquante », vert pour le meilleur, rouge pour le moins bon. */
/** Tablette en portrait : colonnes resserrées, la dernière (marge nette, avoirs en attente) sortait de l'écran (audit 23/12). */
const TABLET_TIGHT = "md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5";

const short = (key: ComparisonKpi) => COMPARISON_KPIS.find((k) => k.key === key)!.short;

function Cell({ f, label, flag, sub }: { f: Figure; label: string; flag?: "best" | "worst"; sub?: string | null }) {
  const tone = flag === "best" ? "text-success font-semibold" : flag === "worst" ? "text-danger font-semibold" : "";
  return (
    <td data-label={label} className="num text-right" title={tip(f)} data-flag={flag ?? ""}>
      <div className="min-w-0 max-md:text-right">
        {f.value === null ? (
          <span data-manque={pourquoiManque(f)} className="text-xs text-muted">
            Donnée manquante
          </span>
        ) : (
          <span className={tone}>{formatFigure(f)}</span>
        )}
        {sub && <p className="text-xs text-muted">{sub}</p>}
      </div>
    </td>
  );
}

/**
 * Comparer les établissements (lot 6 Achats) : classement par ratio matière, pertes et écarts de stock, et un bouton pour
 * recevoir le résumé du lundi par e-mail.
 */
export default async function CompareEstablishmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("stock.view");
  // Les achats et le stock sont lus tous les deux : refus expliqué plutôt qu'une page en erreur (audit 360°, C08-081).
  if (!hasPermission(s.ctx, "purchases.view")) redirect("/acces-refuse?permission=purchases.view");
  const sp = await searchParams;
  const today = todayParis();
  const preset = PERIODS.find((p) => p.code === sp.p) ?? PERIODS[1];
  const period: Period = preset.of(today);
  const [c, digestOn] = await Promise.all([compareEstablishments(s.ctx, period, today), digestEmailEnabled(s.ctx)]);
  const f = c.flags;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Comparer les établissements"
        meta={`${periodLabel(period)} · du meilleur au moins bon ratio matière.`}
        actions={
          <form action={toggleDigestAction}>
            <FormPending />
            <input type="hidden" name="on" value={digestOn ? "0" : "1"} />
            <button
              className={buttonClass(digestOn ? "secondary" : "primary", "sm") + " h-9"}
              data-digest={digestOn ? "on" : "off"}
            >
              {digestOn ? (
                <>
                  <MailCheck className="h-4 w-4" aria-hidden /> Résumé du lundi : activé
                </>
              ) : (
                <>
                  <Mail className="h-4 w-4" aria-hidden /> Recevoir chaque lundi
                </>
              )}
            </button>
          </form>
        }
      />
      <nav aria-label="Période" className="mb-4 flex flex-wrap gap-2">
        {PERIODS.map((p) => (
          <Link
            key={p.code}
            href={`/achats/etablissements?p=${p.code}`}
            aria-current={p.code === preset.code ? "page" : undefined}
            className={buttonClass(p.code === preset.code ? "primary" : "secondary", "sm") + " h-9"}
          >
            {p.label}
          </Link>
        ))}
      </nav>
      <Card>
        {!c.rows.length ? (
          <EmptyState title="Aucun établissement">Ajoutez un restaurant dans Réglages › Mes restaurants.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className={`${tableClass} ${TABLET_TIGHT} ${PHONE_CARDS}`} data-comparison>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Établissement</th>
                  <th className="text-right">CA HT</th>
                  {c.kpis.map((k) => (
                    <th key={k.key} className="text-right">
                      {k.short}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {c.rows.map((r) => (
                  <tr key={r.establishmentId} data-establishment={r.name}>
                    <td className={r.rank === null ? "num max-md:hidden!" : "num"}>
                      {r.rank === 1 && c.rows.length > 1 ? (
                        <Trophy className="h-4 w-4 text-warning" aria-label="Premier" />
                      ) : (
                        (r.rank ?? "—")
                      )}
                    </td>
                    {/* Tour 13 (v0.865) : un nom de restaurant de 80 caractères prenait 10 lignes au téléphone ; 2 au plus. */}
                    <td className="font-medium" title={r.name}>
                      <span className="line-clamp-2 min-w-20 break-words max-md:py-1 max-md:text-base">{r.name}</span>
                    </td>
                    <Cell label="CA HT" f={r.revenue} />
                    <Cell
                      label={short("foodCost")}
                      f={r.figures.foodCost}
                      flag={f.foodCost.get(r.establishmentId)}
                      sub={
                        r.salesLateSince
                          ? `ventes jusqu'au ${day(r.salesLateSince)}`
                          : r.purchasesIncomplete
                            ? "factures incomplètes"
                            : null
                      }
                    />
                    <Cell
                      label={short("purchases")}
                      f={r.figures.purchases}
                      sub={r.receivedAhead ? `reçu : ${formatEUR(r.receivedAhead)}, factures en retard` : null}
                    />
                    <Cell label={short("losses")} f={r.figures.losses} />
                    <Cell label={short("lossRate")} f={r.figures.lossRate} flag={f.lossRate.get(r.establishmentId)} />
                    <Cell
                      label={short("stockGap")}
                      f={r.figures.stockGap}
                      flag={f.stockGap.get(r.establishmentId)}
                      sub={
                        r.stockSalesIncomplete
                          ? "ventes incomplètes"
                          : r.stockGapPeriod
                            ? `${day(r.stockGapPeriod.from)} → ${day(r.stockGapPeriod.to)}`
                            : null
                      }
                    />
                    <Cell
                      label={short("supplierGaps")}
                      f={r.figures.supplierGaps}
                      flag={f.supplierGaps.get(r.establishmentId)}
                    />
                    <Cell
                      label={short("pendingCredits")}
                      f={r.figures.pendingCredits}
                      flag={f.pendingCredits.get(r.establishmentId)}
                    />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted">
          <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
          Estimations ALTAIR, pas la comptabilité.
        </p>
        {/* Au téléphone et sur tablette, rien ne se survole : les calculs s'ouvrent ici (C03-167). */}
        {!!c.rows.length && (
          <details className="mt-3 text-sm" data-comparison-help>
            <summary className="cursor-pointer font-medium text-accent">D&apos;où viennent ces chiffres ?</summary>
            <dl className="mt-3 space-y-3">
              {c.kpis.map((k) => {
                const formula = c.rows.map((r) => r.figures[k.key].formula).find(Boolean);
                return (
                  <div key={k.key}>
                    <dt className="font-medium">{k.short}</dt>
                    {formula && <dd className="text-muted">{formula}</dd>}
                    {c.rows.map((r) =>
                      r.figures[k.key].warnings.length ? (
                        <dd key={r.establishmentId} className="text-muted">
                          {r.name} : {r.figures[k.key].warnings.join(" ")}
                        </dd>
                      ) : null,
                    )}
                  </div>
                );
              })}
            </dl>
          </details>
        )}
      </Card>
    </>
  );
}
