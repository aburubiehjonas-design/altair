import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { maintenanceCostReport } from "@/lib/services/compliance/maintenance-couts";
import { seesRepairCosts } from "@/lib/services/compliance/maintenance-repairs";
import { htKnown, type CostBucket } from "@/lib/maintenance/rules";
import { Money, formatEUR } from "@/lib/finance";
import { D } from "@/lib/finance/decimal";
import { pluriel } from "@/lib/format/pluriel";
import { todayParis } from "@/lib/web/scope";
import { FigureCard } from "@/components/finance/figure";
import { FilterChips } from "@/components/ui/filter-chips";
import { Alert, Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { pickEstablishment } from "../../../rh/rh-shell";
import { AdminShell } from "../../admin-shell";
import { LongList } from "../../long-list";

export const metadata: Metadata = { title: "Administratif · Coûts de réparation" };
const MONTHS = [
  "Janvier",
  "Février",
  "Mars",
  "Avril",
  "Mai",
  "Juin",
  "Juillet",
  "Août",
  "Septembre",
  "Octobre",
  "Novembre",
  "Décembre",
];
const YEARS_SHOWN = 5;
const eur = (v: string) => formatEUR(Money.of(v));

/** Montant d'une ligne : le HT connu ; sans aucun HT, le TTC dit comme tel ; rien de dépensé : un tiret. */
function amount(b: CostBucket) {
  if (htKnown(b)) return eur(b.totalHt);
  return b.count ? `${eur(b.ttcOnly)} TTC` : "—";
}

function Row({ label, href, bucket, hint }: { label: string; href?: string; bucket: CostBucket; hint?: string }) {
  const text = (
    <span className="min-w-0">
      <span className="block break-words font-medium">{label}</span>
      {hint && <span className="block text-xs text-muted">{hint}</span>}
    </span>
  );
  const line = "flex min-h-12 items-center justify-between gap-3 py-2 text-sm";
  const value = <span className="num shrink-0 font-semibold">{amount(bucket)}</span>;
  return href ? (
    <li>
      <Link href={href} className={`${line} hover:text-accent`}>
        {text}
        {value}
      </Link>
    </li>
  ) : (
    <li className={line}>
      {text}
      {value}
    </li>
  );
}

/** Administratif › Pannes et entretien › Coûts (audit 360°, C06-085) : ce que coûtent réparations et entretiens. */
export default async function RepairCostsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("maintenance.view");
  // L'équipe suit les pannes sans voir les montants.
  if (!seesRepairCosts(s.ctx)) notFound();
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const thisYear = Number(todayParis().slice(0, 4));
  const years = Array.from({ length: YEARS_SHOWN }, (_, i) => thisYear - i);
  const year = years.find((y) => String(y) === sp.annee) ?? thisYear;
  const current = year === thisYear;
  const r = await maintenanceCostReport(s.ctx, est.id, year);
  const max = r.report.months.reduce((m, b) => D.max(m, new D(b.totalHt)), new D(0));
  const months = MONTHS.map((label, i) => ({
    label,
    bucket: r.report.months[i]!,
    before: r.prevFull.months[i]!,
  })).filter((m) => m.bucket.count || m.before.count);
  const kinds = r.report.byKind.filter((k) => k.bucket.count);
  const lines = (b: CostBucket) =>
    pluriel(b.count, "facture ou passage", "factures ou passages") +
    (b.ttcOnlyCount && htKnown(b) ? `, dont ${b.ttcOnlyCount} sans montant HT` : "");
  return (
    <AdminShell
      path="/administratif/pannes/couts"
      title="Coûts de réparation"
      description="Ce que vos pannes et vos entretiens coûtent, hors taxes."
      est={est}
      ests={scope.establishments}
      menu={hasPermission(s.ctx, "compliance.view")}
    >
      <FilterChips
        label="Année"
        active={String(year)}
        items={years.map((y) => ({
          key: String(y),
          label: String(y),
          href: `/administratif/pannes/couts?e=${est.id}&annee=${y}`,
        }))}
      />
      <h2 className="sr-only">Chiffres de l&apos;année {year}</h2>
      <div className="mb-5 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4" data-cost-figures>
        <FigureCard
          figure={r.totalFigure}
          previous={current ? r.prevFigure : r.prevFullFigure}
          previousLabel={current ? `${year - 1}, même période` : String(year - 1)}
          lowerIsBetter
          compact
          emphasis
        />
        {current && <FigureCard compact figure={r.monthFigure} />}
        {current && <FigureCard compact figure={r.committedFigure} />}
        {r.shareFigure && <FigureCard compact figure={r.shareFigure} />}
      </div>
      {r.report.total.ttcOnlyCount > 0 && (
        <div className="mb-5" data-ttc-only>
          <Alert
            tone="warning"
            title={`${pluriel(r.report.total.ttcOnlyCount, "facture")} sans montant HT (${eur(r.report.total.ttcOnly)} TTC), à ajouter à ces totaux.`}
          />
        </div>
      )}
      {!r.report.total.count ? (
        <div className="mb-5">
          <EmptyState title={`Aucune dépense notée en ${year}`}>
            Les factures rattachées aux pannes et les passages chiffrés apparaîtront ici.
          </EmptyState>
        </div>
      ) : (
        <div className="mb-5 grid items-start gap-5 lg:grid-cols-2">
          <div className="grid min-w-0 gap-5">
            <Card className="min-w-0" data-cost-months>
              <CardTitle hint={`${year - 1} pour comparer, mois sans dépense non listés`}>Par mois</CardTitle>
              <ul className="divide-y divide-border">
                {months.map(({ label, bucket: b, before }) => (
                  <li key={label} className="py-2 text-sm">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="font-medium">{label}</span>
                      <span className="num font-semibold">{amount(b)}</span>
                    </span>
                    <span className="mt-1 flex items-center gap-3">
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                        <span
                          className="block h-full rounded-full bg-[var(--mod-administratif)]"
                          style={{ width: max.gt(0) ? `${new D(b.totalHt).div(max).times(100).toFixed(0)}%` : "0%" }}
                        />
                      </span>
                      <span className="num text-xs text-muted">
                        {year - 1} : {amount(before)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card className="min-w-0" data-cost-repairers>
              <CardTitle>Par réparateur</CardTitle>
              <LongList
                rows={r.report.byRepairer.map((x) => (
                  <Row key={x.name} label={x.name} bucket={x.bucket} hint={lines(x.bucket)} />
                ))}
              />
            </Card>
            <Card className="min-w-0" data-cost-kinds>
              <CardTitle>Par type</CardTitle>
              <ul className="divide-y divide-border">
                {kinds.map((k) => (
                  <Row key={k.kind} label={k.label} bucket={k.bucket} hint={lines(k.bucket)} />
                ))}
              </ul>
            </Card>
          </div>
          <div className="grid min-w-0 gap-5">
            <Card className="min-w-0" data-cost-equipment>
              <CardTitle>Par équipement</CardTitle>
              <LongList
                rows={r.report.byEquipment.map((x) => (
                  <Row
                    key={x.id}
                    label={x.name}
                    href={`/administratif/pannes/${x.id}`}
                    bucket={x.bucket}
                    hint={lines(x.bucket)}
                  />
                ))}
              />
            </Card>
          </div>
        </div>
      )}
      {current && r.committed.length > 0 && (
        <Card className="mb-5" data-cost-committed>
          <CardTitle hint="Comptées à l'arrivée de la facture">Réparations engagées ({r.committed.length})</CardTitle>
          <LongList
            rows={r.committed.map((x) => (
              <li key={x.issueId}>
                <Link
                  href={`/maintenance/pannes/${x.issueId}`}
                  className="flex min-h-14 items-center justify-between gap-3 py-2.5 text-sm hover:text-accent"
                >
                  <span className="min-w-0">
                    <span className="block break-words font-medium">{x.equipmentName}</span>
                    <span className="block break-words text-xs text-muted">
                      {x.title} · {x.repairer}
                    </span>
                  </span>
                  <span className="num shrink-0 font-semibold">
                    {x.amountHt ? `${eur(x.amountHt)} HT` : `${eur(x.amountTtc!)} TTC`}
                  </span>
                </Link>
              </li>
            ))}
          />
        </Card>
      )}
      <p className="text-xs leading-relaxed text-muted">
        Factures rattachées, à leur date, plus les passages chiffrés dont la panne n&apos;a pas de facture. C&apos;est
        une estimation de gestion : Pennylane reste la comptabilité officielle.
      </p>
    </AdminShell>
  );
}
