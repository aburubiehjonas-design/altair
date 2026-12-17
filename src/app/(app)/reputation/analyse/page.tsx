import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { REPUTATION_PERIODS } from "@/lib/reputation/rules";
import { reputationComparison, reputationMonthly } from "@/lib/services/marketing/reputation";
import { todayParis } from "@/lib/web/scope";
import { FigureInline } from "@/components/finance/figure";
import { Alert, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import type { Figure } from "@/lib/finance";
import { loadScope } from "../../scope-data";
import { RatingChart } from "./rating-chart";

export const metadata: Metadata = { title: "Analyse des avis" };
const WARNING =
  "Avis saisis ou importés à la main dans ALTAIR : Google et Meta ne sont pas connectés (K-085). Les chiffres ne couvrent que les avis enregistrés.";
const frDay = (iso: string) => iso.split("-").reverse().join("/");

/** Cellule : la Figure, ou « Donnée manquante » avec son motif. */
function Cell({ f, suffix = "" }: { f: Figure; suffix?: string }) {
  if (f.value === null)
    return (
      <span className="text-xs text-muted" data-figure={f.key} title={f.warnings.join(" · ")}>
        Donnée manquante<span className="block text-xs">{f.warnings[0]}</span>
      </span>
    );
  return (
    <>
      <FigureInline figure={f} />
      {suffix}
    </>
  );
}

export default async function ReputationAnalysisPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reviews.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  if (!scope.establishments.length) return <EmptyState title="Aucun établissement accessible" />;
  const today = todayParis();
  const preset = typeof sp.p === "string" ? sp.p : "12m";
  const [cmp, monthly] = await Promise.all([
    reputationComparison(s.ctx, { selection: scope.selection, preset }, today),
    reputationMonthly(s.ctx, { selection: scope.selection }, today),
  ]);
  const rows = cmp.total ? [...cmp.rows, cmp.total] : cmp.rows;
  const pill = (on: boolean) =>
    `inline-flex h-10 shrink-0 items-center rounded-full border px-3 text-xs font-semibold lg:h-8 ${on ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`;
  const link = (p: string) =>
    `/reputation/analyse?${new URLSearchParams({ p, ...(typeof sp.e === "string" ? { e: sp.e } : {}) })}`;
  const scopeName =
    scope.selection === "all"
      ? "tous les établissements"
      : (scope.establishments.find((e) => e.id === scope.selection)?.name ?? "");
  return (
    <>
      <PageHeader
        eyebrow={`Marketing · Google · ${scopeName}`}
        title="Analyse des avis"
        description="Évolution de la note moyenne mois par mois, et comparatif entre établissements : note, nombre d'avis, taux et délai de réponse."
      />
      <div className="mb-4">
        <Alert tone="warning" title={WARNING} />
      </div>
      <Card className="mb-6">
        <CardTitle hint="12 derniers mois. Un mois sans avis est marqué « — » (Donnée manquante), jamais 0.">
          Note moyenne par mois
        </CardTitle>
        {monthly.every((p) => p.figure.value === null) ? (
          <p className="text-sm text-muted">Donnée manquante : aucun avis sur les 12 derniers mois.</p>
        ) : (
          <RatingChart points={monthly} />
        )}
      </Card>
      <Card>
        <CardTitle
          hint={`Du ${frDay(cmp.period.from)} au ${frDay(cmp.period.to)}. Délai : date d'enregistrement de la réponse dans ALTAIR (K-153).`}
        >
          Comparatif entre établissements
        </CardTitle>
        <nav aria-label="Période" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:px-0">
          {REPUTATION_PERIODS.map((p) => (
            <Link
              key={p.code}
              href={link(p.code)}
              aria-current={cmp.period.code === p.code ? "page" : undefined}
              className={pill(cmp.period.code === p.code)}
            >
              {p.label}
            </Link>
          ))}
        </nav>
        <div className="hidden lg:block">
          <table className={tableClass}>
            <thead>
              <tr>
                <th scope="col">Établissement</th>
                <th scope="col">Note moyenne</th>
                <th scope="col">Avis</th>
                <th scope="col">Taux de réponse</th>
                <th scope="col">Délai moyen de réponse</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.establishmentId ?? "total"}
                  data-establishment={r.establishmentId ?? "ensemble"}
                  className={r.establishmentId ? "" : "font-semibold"}
                >
                  <th scope="row" className="text-left font-medium">
                    {r.name}
                  </th>
                  <td>
                    <Cell f={r.average} suffix=" / 5" />
                  </td>
                  <td>
                    <Cell f={r.count} />
                  </td>
                  <td>
                    <Cell f={r.responseRate} />
                  </td>
                  <td>
                    <Cell f={r.responseDelay} suffix=" j" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="space-y-3 lg:hidden">
          {rows.map((r) => (
            <li
              key={r.establishmentId ?? "total"}
              className="rounded-xl border border-border bg-surface-2/60 p-4"
              data-establishment={r.establishmentId ?? "ensemble"}
            >
              <p className="mb-2 text-sm font-semibold">{r.name}</p>
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <div>
                  <dt className="text-xs text-muted">Note moyenne</dt>
                  <dd>
                    <Cell f={r.average} suffix=" / 5" />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Avis</dt>
                  <dd>
                    <Cell f={r.count} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Taux de réponse</dt>
                  <dd>
                    <Cell f={r.responseRate} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Délai moyen</dt>
                  <dd>
                    <Cell f={r.responseDelay} suffix=" j" />
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
