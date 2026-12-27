import type { ReactNode } from "react";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DATA_STATUS_LABEL, type DataStatus } from "@/lib/finance";
import { dayLabel, isNegative, monthName, monthTitle, signed } from "@/lib/administratif/objectives";
import type { periodKpis } from "@/lib/administratif/objective-pdf";
import { fmtDateTime } from "@/lib/format/date-heure";
import { Badge, Card } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { AdminShell } from "../admin-shell";

const BASE = "/administratif/objectif";
const TABS = [
  { path: "", label: "Objectif" },
  { path: "/semaine", label: "Semaine" },
  { path: "/bilan", label: "Bilan du mois" },
];

/** En-tête commun des trois pages d'Objectif et analyses. */
export function ObjectifShell({
  tab,
  description,
  est,
  ests,
  actions,
  children,
}: {
  tab: "" | "/semaine" | "/bilan";
  description: ReactNode;
  est: { id: string };
  ests: { id: string; name: string }[];
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <AdminShell
      path={BASE + tab}
      title="Objectif et analyses"
      description={description}
      est={est}
      ests={ests}
      actions={actions}
    >
      <nav aria-label="Objectif et analyses" className="mb-5 flex gap-1 border-b border-border print:hidden">
        {TABS.map((t) => (
          <Link
            key={t.path}
            href={`${BASE}${t.path}?e=${est.id}`}
            aria-current={t.path === tab ? "page" : undefined}
            className={cn(
              "-mb-px inline-flex h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm font-semibold sm:px-4",
              t.path === tab ? "border-accent text-accent" : "border-transparent text-muted hover:text-fg",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {children}
    </AdminShell>
  );
}

/** Titre d'une période avec ses flèches : la précédente, la suivante. */
export function PeriodNav({
  title,
  before,
  after,
}: {
  title: string;
  before: { href: string; label: string };
  after: { href: string; label: string } | null;
}) {
  const arrow =
    "grid h-11 w-11 shrink-0 place-items-center rounded-btn border border-border bg-surface hover:border-border-strong hover:bg-surface-2";
  return (
    <div className="mb-4 flex items-center gap-3">
      <Link href={before.href} aria-label={before.label} className={arrow}>
        <ChevronLeft className="h-4 w-4" aria-hidden />
      </Link>
      <h2 className="min-w-0 text-center text-lg font-semibold sm:text-left" data-period>
        {title}
      </h2>
      {after && (
        <Link href={after.href} aria-label={after.label} className={arrow}>
          <ChevronRight className="h-4 w-4" aria-hidden />
        </Link>
      )}
    </div>
  );
}

export type Kpi = ReturnType<typeof periodKpis>[number];
export function KpiTile({ label, value, sub, note, good }: Kpi) {
  const missing = value === "Donnée manquante";
  return (
    <Card data-kpi={label}>
      <p className="text-sm text-muted">{label}</p>
      <p
        className={cn(
          "num mt-1 break-words font-bold tracking-[-0.02em]",
          missing ? "text-lg text-muted" : "text-2xl max-[359px]:text-lg",
        )}
      >
        {value}
      </p>
      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
        {sub}
        {note && (
          <Badge tone={good === null || good === undefined ? "neutral" : good ? "success" : "danger"}>{note}</Badge>
        )}
      </p>
    </Card>
  );
}
export const KpiRow = ({ list }: { list: Kpi[] }) => (
  <div className={cn("grid grid-cols-2 gap-3 sm:gap-4", list.length > 3 ? "xl:grid-cols-4" : "lg:grid-cols-3")}>
    {list.map((k) => (
      <KpiTile key={k.label} {...k} />
    ))}
  </div>
);

/**
 * Écart à l'objectif : une barre par jour ou par semaine, au-dessus de la ligne quand c'est mieux, en dessous sinon. La valeur
 * est écrite sur chaque barre, avec son signe : la couleur ne porte jamais seule l'information.
 */
export function GapChart({ rows, label }: { rows: { label: string; gap: string | null }[]; label: string }) {
  // Hauteur d'affichage seulement : les montants restent des chaînes décimales.
  const v = rows.map((r) => (r.gap === null ? 0 : Number(r.gap)));
  const top = Math.max(0, ...v),
    low = Math.min(0, ...v),
    span = top - low || 1;
  const upPart = (top / span) * 100;
  const twoLines = rows.some((r) => r.label.length > 7);
  return (
    <>
      <ol className="flex h-64 gap-1 sm:gap-2" aria-label={label} data-gap-chart>
        {rows.map((r, i) => {
          const up = v[i]! >= 0;
          const size = (Math.abs(v[i]!) / span) * 100;
          const text = r.gap === null ? "–" : signed(r.gap);
          // Téléphone : sept montants côte à côte se chevauchaient ; l'unité est écrite une fois sous le graphique.
          const montant = (
            <>
              {text.replace(/\s*€$/, "")}
              {text.endsWith("€") && <span className="max-sm:hidden"> €</span>}
            </>
          );
          return (
            <li
              key={r.label}
              className="flex min-w-0 flex-1 flex-col"
              title={`${r.label} : ${r.gap === null ? "donnée manquante" : text}`}
            >
              <div className="flex min-h-0 flex-1 flex-col py-6" aria-hidden={r.gap === null}>
                <div className="flex flex-col items-center justify-end" style={{ height: `${upPart}%` }}>
                  {up && (
                    <>
                      <span className="num -mt-6 whitespace-nowrap pb-1 text-xs font-semibold tracking-tight max-sm:tracking-tighter">
                        {montant}
                      </span>
                      {r.gap !== null && (
                        <span
                          data-barre
                          className="w-full max-w-12 shrink-0 rounded-t bg-success"
                          style={{ height: `${upPart ? (size / upPart) * 100 : 0}%`, minHeight: 2 }}
                        />
                      )}
                    </>
                  )}
                </div>
                <div
                  className="flex flex-col items-center border-t border-border-strong"
                  style={{ height: `${100 - upPart}%` }}
                >
                  {!up && (
                    <>
                      <span
                        data-barre
                        className="w-full max-w-12 shrink-0 rounded-b bg-danger"
                        style={{ height: `${upPart < 100 ? (size / (100 - upPart)) * 100 : 0}%`, minHeight: 2 }}
                      />
                      <span className="num -mb-6 whitespace-nowrap pt-1 text-xs font-semibold tracking-tight max-sm:tracking-tighter">
                        {montant}
                      </span>
                    </>
                  )}
                </div>
              </div>
              {/* Deux lignes réservées au téléphone : « 16 au 22 » passe à la ligne et remontait la ligne du zéro de sa barre. */}
              <span className={cn("pt-1 text-center text-xs text-muted", twoLines && "h-9 sm:h-auto")}>{r.label}</span>
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-xs text-muted sm:hidden">Montants en euros.</p>
    </>
  );
}

/** Barres horizontales d'une seule série, la valeur écrite au bout. */
export function BarList({ rows }: { rows: { label: string; value: string | null; text: string; hint?: string }[] }) {
  const top = Math.max(1, ...rows.map((r) => Number(r.value ?? 0)));
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li
          key={r.label}
          title={`${r.label} : ${r.text}`}
          className="grid grid-cols-[minmax(0,6.5rem)_minmax(1.5rem,1fr)_auto] items-center gap-3"
        >
          <span className="min-w-0 break-words text-sm leading-tight">{r.label}</span>
          <span className="block h-5">
            <span
              data-barre
              className="block h-full rounded-r bg-[var(--mod-administratif)]"
              style={{ width: `${(Number(r.value ?? 0) / top) * 100}%` }}
            />
          </span>
          <span className="num min-w-16 text-right text-sm font-semibold">
            {r.text}
            {r.hint && <span className="block text-xs font-normal text-muted">{r.hint}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export const Insights = ({ list }: { list: { title: string; text: string }[] }) => (
  <ul className="space-y-3" data-insights>
    {list.map((x) => (
      <li key={x.title} className="text-sm leading-relaxed">
        <strong className="block">{x.title}</strong>
        {x.text}
      </li>
    ))}
  </ul>
);

export const Meter = ({ pct }: { pct: string | null }) => (
  <span className="mt-2 block h-2 overflow-hidden rounded-full bg-surface-3" aria-hidden>
    <span
      data-barre
      className="block h-full rounded-full bg-[var(--mod-administratif)]"
      style={{ width: `${Math.max(0, Math.min(100, Number(pct ?? 0)))}%` }}
    />
  </span>
);

/** Couleur d'un écart écrit en toutes lettres, avec son signe. */
export const Gap = ({ value }: { value: string }) => (
  <span className={cn("num font-semibold", isNegative(value) ? "text-danger" : "text-success")}>{signed(value)}</span>
);

/** D'où viennent les chiffres de la page : source, dernier jour de vente, statut, dernier import. */
export function Provenance({
  source,
  children,
}: {
  source: { status: DataStatus; through: string | null; lastImport: string | null; isDemo: boolean };
  children?: ReactNode;
}) {
  return (
    <p className="mt-5 text-xs leading-relaxed text-muted" data-provenance>
      {source.through
        ? `Ventes TTC de la caisse, jusqu'au ${dayLabel(source.through)} ${monthName(source.through.slice(0, 7))} (${DATA_STATUS_LABEL[source.status].toLowerCase()}).`
        : "Aucune vente importée."}{" "}
      {source.lastImport && `Dernier import le ${fmtDateTime(source.lastImport)}. `}
      {children} Ce sont des chiffres de gestion : la comptabilité officielle reste dans Pennylane.
      {source.isDemo && " Données de démonstration."}
    </p>
  );
}

/** Aucune vente sur la période. `last` : des ventes existent ailleurs, la caisse n'est donc plus « à relier » (C05-133). */
export const NoSales = ({
  last,
  canConnect,
}: {
  last: { through: string; href: string } | null;
  /** Droit de relier un compte : sinon, la personne prévient le propriétaire (C05-134). */
  canConnect: boolean;
}) => (
  <Card className="text-sm">
    <p className="font-semibold">Donnée manquante : aucune vente importée sur cette période.</p>
    {last && (
      <p className="mt-1">
        Les dernières ventes reçues sont celles du {dayLabel(last.through)} {monthTitle(last.through.slice(0, 7))}.{" "}
        <LienIci
          href={last.href}
          className="inline-flex min-h-11 items-center font-semibold text-accent hover:underline"
        >
          Voir les dernières ventes
        </LienIci>
      </p>
    )}
    <p className="mt-1 text-muted">
      {canConnect ? (
        <>
          {last ? "S'il en manque, vérifiez l'import de la caisse dans " : "Reliez votre caisse dans "}
          <LienIci href="/administration/connexions" className="font-semibold text-accent hover:underline">
            Réglages › Connexions
          </LienIci>
          .
        </>
      ) : last ? (
        "S'il en manque, prévenez le propriétaire du compte : lui seul relie la caisse."
      ) : (
        "La caisse n'est pas reliée : le propriétaire du compte le fait dans Réglages › Connexions."
      )}{" "}
      Les analyses se remplissent toutes seules.
    </p>
  </Card>
);
