import { pourquoiManque } from "@/lib/help/manques";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PhoneTable } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import { ScopeFilter } from "@/components/shell/period-filter";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import {
  Money,
  comparisonPeriod,
  daysInPeriod,
  formatEURRond,
  figureChange,
  type Figure,
  type GroupBreakdown,
} from "@/lib/finance";
import { getSalesDetail } from "@/lib/services/finance/sales-detail";
import { SalesVolumeError } from "@/lib/services/finance/sales";
import { lateSalesSeen } from "@/lib/services/finance/forecast";
import { previousPeriod } from "@/lib/reports/period";
import { todayParis } from "@/lib/web/scope";
import { yearCompareMode } from "@/lib/services/team/my-money";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  PageHeader,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { FigureCard, formatFigure } from "@/components/finance/figure";
import { loadScope } from "../../scope-data";
import { DetailFilterForm, detailQuery, parseDetailFilters } from "../detail-filters";
import { pluriel } from "@/lib/format/pluriel";
import { PhoneFold } from "@/components/ui/phone-fold";
import { Ensuite } from "@/components/ui/ensuite";
import { connu } from "@/lib/format/dictionnaire";

export const metadata: Metadata = { title: "Ventes détaillées" };

const fmtDay = (d: string) => d.split("-").reverse().join("/");

/** Valeur d'une Figure dans un tableau : « Donnée manquante » si absente, formule et alertes au survol. */
function V({ f, className = "" }: { f: Figure; className?: string }) {
  const title = [f.formula, ...f.warnings].join(" · ");
  if (f.value === null)
    return (
      <span
        data-manque={pourquoiManque(f)}
        className={`text-xs text-muted ${className}`}
        title={title}
        data-figure={f.key}
      >
        Donnée manquante
      </span>
    );
  return (
    <span className={`num ${className}`} title={title} data-figure={f.key}>
      {formatFigure(f)}
    </span>
  );
}

function Delta({ cur, prev }: { cur: Figure; prev: Figure }) {
  const c = figureChange(cur, prev);
  if (!c.text) return <span className="text-xs text-muted">—</span>;
  return (
    <span
      className={`num text-xs font-medium ${c.direction === "up" ? "text-success" : c.direction === "down" ? "text-danger" : "text-muted"}`}
    >
      {c.text}
    </span>
  );
}

function Coverage({ f }: { f: Figure }) {
  if (f.value === null) return null;
  return (
    <p className="mt-2 text-xs text-muted">
      Couverture : {formatFigure(f)} · {f.formula}
      {f.warnings[0] ? ` · ${f.warnings[0]}` : ""}
    </p>
  );
}

function GroupTable({
  title,
  hint,
  g,
  first,
  testId,
  showDays = true,
  daysLabel = "Jours",
  extra,
}: {
  title: string;
  hint?: string;
  g: GroupBreakdown;
  first: string;
  testId: string;
  showDays?: boolean;
  daysLabel?: string;
  extra?: "server";
}) {
  return (
    <Card data-section={testId}>
      <CardTitle hint={hint}>{title}</CardTitle>
      {g.rows.length === 0 ? (
        <p className="text-sm text-muted">
          Donnée manquante : {g.coverage.warnings[0] ?? "information absente des ventes importées."}
        </p>
      ) : (
        // Audit design (v0.755) : un tableau qui défile de côté est atteignable au clavier (axe scrollable-region-focusable).
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={title}>
          <PhoneTable className={`${tableClass} [&_th.text-right]:text-right [&_td]:whitespace-nowrap`}>
            <thead>
              <tr>
                <th>{first}</th>
                <th className="text-right">CA HT</th>
                <th className="text-right">Part</th>
                <th className="text-right">Tickets</th>
                <th className="text-right">Ticket moyen TTC</th>
                <th className="text-right">Couverts</th>
                <th className="text-right">Articles / ticket</th>
                {showDays && (
                  <>
                    <th className="text-right">{daysLabel}</th>
                    <th className="text-right">CA HT moyen</th>
                  </>
                )}
                {extra === "server" && (
                  <>
                    <th className="text-right">Remises TTC</th>
                    <th className="text-right">Taux de remise</th>
                    <th className="text-right">Offerts TTC</th>
                    <th className="text-right">Lignes négatives</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {g.rows.map((r) => (
                <tr key={r.key}>
                  <td>
                    {r.label}
                    {r.sharePct.value !== null && (
                      <span
                        aria-hidden
                        className="mt-1 block h-1.5 rounded-full bg-accent/70"
                        style={{ width: `${Math.min(100, Math.max(1, Math.round(Number(r.sharePct.value))))}%` }}
                      />
                    )}
                  </td>
                  <td className="text-right">
                    <V f={r.ht} />
                  </td>
                  <td className="text-right">
                    <V f={r.sharePct} />
                  </td>
                  <td className="text-right">
                    <V f={r.tickets} />
                  </td>
                  <td className="text-right">
                    <V f={r.averageTicketTtc} />
                  </td>
                  <td className="text-right">
                    <V f={r.covers} />
                  </td>
                  <td className="text-right">
                    <V f={r.itemsPerTicket} />
                  </td>
                  {showDays && (
                    <>
                      <td className="text-right">
                        <V f={r.days} />
                      </td>
                      <td className="text-right">
                        <V f={r.averageHtPerDay} />
                      </td>
                    </>
                  )}
                  {extra === "server" && (
                    <>
                      <td className="text-right">
                        <V f={r.discountTtc} />
                      </td>
                      <td className="text-right">
                        <V f={r.discountRatePct} />
                      </td>
                      <td className="text-right">
                        <V f={r.compTtc} />
                      </td>
                      <td className="text-right">
                        <V f={r.refundLines} />
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </PhoneTable>
          <MotsDuTableau
            mots={{
              Part: "Sur 100 € de ventes hors taxes, combien viennent de cette ligne.",
              "Ticket moyen TTC": "Ce que rapporte un ticket en moyenne, taxes comprises.",
              "Articles / ticket": "Combien d'articles sont vendus sur un ticket, en moyenne.",
            }}
          />
          <Coverage f={g.coverage} />
        </div>
      )}
    </Card>
  );
}

const SORTS = { ca: "CA HT", qte: "Quantité", tickets: "Tickets", evol: "Évolution" } as const;
type SortKey = keyof typeof SORTS;

const addDaysIso = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export default async function SalesDetailPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("sales.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const filters = parseDetailFilters(sp);
  const cmp = sp.cmp === "n1" ? "n1" : sp.cmp === "aucune" ? "aucune" : "prec";
  // C19-086 : même règle que Mon argent et Budget (mois entiers : mêmes dates ; sinon mêmes jours de la semaine).
  const whole =
    cmp === "n1"
      ? comparisonPeriod(scope.period, yearCompareMode(scope.period))
      : cmp === "prec"
        ? previousPeriod(scope.period)
        : null;
  // Dernières ventes pas encore reçues (C19-181) : la période de comparaison perd les mêmes jours, sinon fausse baisse.
  const late = whole ? await lateSalesSeen(s.ctx, scope.establishmentIds, scope.period, todayParis()) : [];
  const until = late
    .map((l) => l.until)
    .sort()
    .at(-1);
  const short = !!until && until >= scope.period.from && late.length === scope.establishmentIds.length;
  const compare =
    whole && short
      ? { from: whole.from, to: addDaysIso(whole.to, 1 - daysInPeriod({ from: until, to: scope.period.to })) }
      : whole;
  const sort: SortKey = typeof sp.tri === "string" && connu(SORTS, sp.tri) ? sp.tri : "ca";
  const d = await getSalesDetail(s.ctx, scope.establishmentIds, scope.period, { compare, filters }).catch(
    (e: unknown) => {
      if (e instanceof SalesVolumeError) return e;
      throw e;
    },
  );
  if (d instanceof SalesVolumeError)
    return (
      <>
        {/* FIN-15 : jamais d'impasse : les filtres restent là, avec deux raccourcis plus légers. */}
        <PageHeader
          eyebrow="ALTAIR Ventes"
          title="Ventes détaillées"
          actions={
            <ScopeFilter
              action="/ventes/analyse"
              establishments={scope.establishments}
              selected={scope.selection}
              from={scope.period.from}
              to={scope.period.to}
            />
          }
        />
        <div data-sales-volume className="space-y-3">
          <Alert tone="warning" title="Période trop volumineuse">
            {d.message}
          </Alert>
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/ventes/analyse?${new URLSearchParams({ e: scope.selection, from: addDaysIso(scope.period.to, -6), to: scope.period.to })}`}
              className={buttonClass("secondary", "sm")}
            >
              Les 7 derniers jours
            </Link>
            {scope.establishments.length > 1 && (
              <Link
                href={`/ventes/analyse?${new URLSearchParams({ e: scope.establishments[0]!.id, from: scope.period.from, to: scope.period.to })}`}
                className={buttonClass("secondary", "sm")}
              >
                Même période, {scope.establishments[0]!.name}
              </Link>
            )}
          </div>
        </div>
      </>
    );
  const cmpLabel = cmp === "n1" ? "N-1" : "Période précédente";
  const base = { e: scope.selection, from: scope.period.from, to: scope.period.to };
  const q = (extra: Record<string, string | null> = {}) => detailQuery(base, d.filters, { cmp, tri: sort, ...extra });
  const num = (f: Figure) => (f.value === null ? null : Money.of(f.value));
  const products = [...d.products.rows].sort((a, b) => {
    if (sort === "qte") return (num(b.quantity)?.compare(num(a.quantity) ?? Money.zero()) ?? -1) || a.rank - b.rank;
    if (sort === "tickets") return Number(b.tickets.value) - Number(a.tickets.value) || a.rank - b.rank;
    if (sort === "evol") {
      const diff = (r: typeof a) =>
        r.previousHt.value === null ? null : Money.of(r.ht.value!).sub(Money.of(r.previousHt.value));
      const da = diff(a),
        db = diff(b);
      return db && da ? db.compare(da) : db ? 1 : da ? -1 : a.rank - b.rank;
    }
    return a.rank - b.rank;
  });
  const max = d.heatmap.max ? Money.of(d.heatmap.max) : null;
  const heat = (v: string | null) =>
    v && max && !max.isZero()
      ? Math.max(0, Math.min(1, Number(Money.of(v).div(max.amount).mul(100).round().toFixed()) / 100))
      : 0;
  const k = d.kpis,
    pk = d.previousKpis;
  const filtered = Object.values(d.filters).some(Boolean);

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Ventes"
        title="Ventes détaillées"
        description="Analyse des ventes importées par ticket, produit, service, heure, serveur, table et canal. Chiffres de gestion calculés sur vos fichiers de caisse : Cashpad reste la caisse officielle et Pennylane la comptabilité."
        actions={
          <span className="flex flex-wrap gap-2">
            <Link href={`/ventes/tickets?${q()}`} className={buttonClass("secondary", "sm")}>
              Tickets
            </Link>
            <Link href="/ventes" className={buttonClass("secondary", "sm")}>
              Importer
            </Link>
            <Link href="/ventes/reglages" className={buttonClass("secondary", "sm")}>
              Réglages
            </Link>
          </span>
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      <DetailFilterForm
        action="/ventes/analyse"
        establishments={scope.establishments}
        selection={scope.selection}
        period={scope.period}
        filters={d.filters}
        options={d.options}
        extra={{ tri: sort }}
      >
        <div>
          <label htmlFor="d-cmp" className="mb-1.5 block text-meta font-medium text-fg">
            Comparer à
          </label>
          <select
            id="d-cmp"
            name="cmp"
            defaultValue={cmp}
            className="h-10 w-full rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs sm:w-auto"
          >
            <option value="prec">Période précédente</option>
            <option value="n1">Même période N-1</option>
            <option value="aucune">Aucune</option>
          </select>
        </div>
      </DetailFilterForm>
      {filtered && (
        <p className="-mt-4 mb-4 text-xs text-muted" data-filtered>
          Filtres appliqués ligne à ligne : un ticket servi par deux serveurs ou sur deux services est partagé.{" "}
          <Link
            className="text-accent hover:underline"
            href={`/ventes/analyse?${detailQuery(base, {}, { cmp, tri: sort })}`}
          >
            Retirer les filtres
          </Link>
        </p>
      )}
      {d.serverHidden && (
        <div className="mb-4">
          <Alert
            tone="info"
            title="Détail par serveur masqué : il faut le droit « Équipe » (donnée personnelle de salarié)."
          />
        </div>
      )}
      {d.lineCount > 0 && d.v2Lines === 0 && (
        <div className="mb-4">
          <Alert
            tone="warning"
            title="Ventes de la période au format « fichier de caisse simple » : le détail par produit, heure, service, serveur et table n'est pas disponible."
          >
            Importez vos ventes au format détaillé (une ligne par article, avec heure, produit, serveur, table) depuis{" "}
            <Link href="/ventes" className="text-accent hover:underline">
              Ventes
            </Link>
            .
          </Alert>
        </div>
      )}

      {d.lineCount === 0 ? (
        <Card>
          <EmptyState
            title="Aucune vente sur la période (ou avec ces filtres)"
            action={
              <Link href="/ventes" className={buttonClass("secondary", "sm")}>
                Importer des ventes
              </Link>
            }
          >
            Les ventes arrivent par import de fichier tant que l&apos;accès à l&apos;API de caisse n&apos;est pas
            vérifié.
          </EmptyState>
        </Card>
      ) : (
        <>
          <section
            aria-label="Indicateurs"
            className="grid items-stretch grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-4"
          >
            <h2 className="sr-only">Chiffres clés</h2>

            {(
              [
                ["revenueHt", false],
                ["tickets", false],
                ["averageTicketTtc", false],
                ["covers", false],
                ["averageCoverTtc", false],
                ["itemsPerTicket", false],
                ["discountsTtc", true],
                ["compsTtc", true],
              ] as const
            ).map(([key, lower]) => (
              <FigureCard
                compact
                key={key}
                figure={k[key]}
                previous={pk?.[key]}
                previousLabel={cmpLabel}
                lowerIsBetter={lower}
              />
            ))}
          </section>
          {compare && (
            <p className="mt-2 text-xs text-muted">
              Comparaison : {cmp === "n1" ? "N-1" : "période précédente"} du {fmtDay(compare.from)} au{" "}
              {fmtDay(compare.to)}, mêmes filtres.
              {until && (
                <span data-late-sales>
                  {" "}
                  {short
                    ? `Ventes reçues jusqu'au ${fmtDay(until)} : les jours manquants sont retirés de la comparaison.`
                    : `Les dernières ventes de ${late.map((l) => scope.establishments.find((e) => e.id === l.id)?.name).join(", ")} ne sont pas encore reçues : l'évolution peut paraître trop basse.`}
                </span>
              )}
            </p>
          )}

          <Ensuite>
            <Card className="mt-6" data-section="products">
              <CardTitle
                wrap
                hint="Produits tels que libellés dans la caisse (regroupés sans tenir compte des majuscules, accents et espaces). Prix moyen = encaissé après remise."
                action={
                  <span className="flex shrink-0 gap-0.5 rounded-btn bg-surface-2 p-0.5 text-xs">
                    {(Object.keys(SORTS) as SortKey[]).map((sk) => (
                      <Link
                        key={sk}
                        href={`/ventes/analyse?${q({ tri: sk })}`}
                        aria-current={sk === sort ? "true" : undefined}
                        className={
                          sk === sort
                            ? "whitespace-nowrap rounded-lg bg-surface px-2.5 py-1 font-semibold text-accent shadow-xs"
                            : "whitespace-nowrap rounded-lg px-2.5 py-1 font-medium text-muted hover:text-fg"
                        }
                      >
                        {SORTS[sk]}
                      </Link>
                    ))}
                  </span>
                }
              >
                Produits vendus
              </CardTitle>
              {products.length === 0 ? (
                <p className="text-sm text-muted">Donnée manquante : {d.products.coverage.warnings[0]}</p>
              ) : (
                <div className="max-h-144 overflow-auto">
                  <PhoneTable className={`${tableClass} [&_th.text-right]:text-right [&_td]:whitespace-nowrap`}>
                    <thead>
                      <tr>
                        <th>Produit</th>
                        <th>Catégorie</th>
                        <th className="text-right">Quantité</th>
                        <th className="text-right">CA HT</th>
                        <th className="text-right">Part</th>
                        <th className="text-right">Prix moyen TTC</th>
                        <th className="text-right">Tickets</th>
                        <th className="text-right">Présence</th>
                        <th className="text-right">Offerts TTC</th>
                        {compare && (
                          <>
                            <th className="text-right">CA HT {cmp === "n1" ? "N-1" : "préc."}</th>
                            <th className="text-right">Évol.</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {products.map((r) => (
                        <tr key={r.key} data-product={r.label}>
                          {/* Le produit en premier : au téléphone, il est le titre de sa carte (le rang seul n'y disait rien). */}
                          <td>
                            <span className="num mr-2 inline-block min-w-5 text-xs font-normal text-muted">
                              {r.rank}
                              {r.previousRank !== null && r.previousRank !== r.rank && (
                                <span
                                  className={`ml-1 ${r.previousRank > r.rank ? "text-success" : "text-danger"}`}
                                  title={`Rang sur la période de comparaison : ${r.previousRank}`}
                                >
                                  {r.previousRank > r.rank ? "▲" : "▼"}
                                </span>
                              )}
                            </span>
                            {r.label}
                            {r.code && <span className="ml-1 text-xs text-muted">({r.code})</span>}
                          </td>
                          <td className="text-xs text-muted">{r.category ?? "—"}</td>
                          <td className="text-right">
                            <V f={r.quantity} />
                          </td>
                          <td className="text-right">
                            <V f={r.ht} />
                          </td>
                          <td className="text-right">
                            <V f={r.sharePct} />
                          </td>
                          <td className="text-right">
                            <V f={r.averagePriceTtc} />
                          </td>
                          <td className="text-right">
                            <V f={r.tickets} />
                          </td>
                          <td className="text-right">
                            <V f={r.attachRatePct} />
                          </td>
                          <td className="text-right">
                            <V f={r.compTtc} />
                          </td>
                          {compare && (
                            <>
                              <td className="text-right">
                                <V f={r.previousHt} />
                              </td>
                              <td className="text-right">
                                <Delta cur={r.ht} prev={r.previousHt} />
                              </td>
                            </>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </PhoneTable>
                  <MotsDuTableau
                    mots={{
                      Part: "Sur 100 € de ventes hors taxes, combien viennent de ce produit.",
                      Présence: "Sur 100 tickets, combien contiennent ce produit.",
                      "Offerts TTC":
                        "La valeur, au prix de la carte, de ce qui a été offert. Elle n'est pas comptée dans les ventes.",
                    }}
                  />
                </div>
              )}
              <Coverage f={d.products.coverage} />
              {d.products.gone.length > 0 && (
                <details className="mt-3" data-section="products-gone">
                  <summary className="cursor-pointer text-sm font-medium">
                    {pluriel(d.products.gone.length, "produit vendu")} sur la période de comparaison mais pas sur
                    celle-ci
                  </summary>
                  <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
                    {d.products.gone.map((g) => (
                      <li key={g.key}>
                        {g.label} : <V f={g.previousHt} /> HT, quantité <V f={g.previousQuantity} />
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </Card>
          </Ensuite>

          <PhoneFold label="Voir l’affluence par jour et par heure" className="max-sm:mt-6">
            <Card className="mt-6" data-section="heatmap">
              <CardTitle hint="CA HT moyen par jour de vente, par jour de la semaine et par heure de vente. Plus la case est foncée, plus le créneau rapporte.">
                Affluence : jours × heures
              </CardTitle>
              {d.heatmap.cells.length === 0 ? (
                <p className="text-sm text-muted">Donnée manquante : {d.heatmap.coverage.warnings[0]}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-separate border-spacing-1 text-xs">
                    <thead>
                      <tr>
                        <th className="px-1 pb-1.5 text-left font-semibold text-muted">Jour</th>
                        {d.heatmap.hours.map((h) => (
                          <th key={h} className="px-1 pb-1.5 text-center font-medium text-muted">
                            {h} h
                          </th>
                        ))}
                        <th className="px-1 pb-1.5 text-right font-semibold text-muted">Moyenne / jour</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.heatmap.byWeekday.map((w) => (
                        <tr key={w.weekday}>
                          <td className="whitespace-nowrap pr-3 font-medium text-fg">{w.label}</td>
                          {d.heatmap.hours.map((h) => {
                            const c = d.heatmap.cells.find((x) => x.weekday === w.weekday && x.hour === h)!;
                            const a = heat(c.averageHt.value);
                            return (
                              <td
                                key={h}
                                className="num h-9 min-w-14 rounded-lg bg-surface-2/60 px-1 text-center font-medium"
                                style={{
                                  background: a
                                    ? `color-mix(in oklab, var(--accent) ${Math.round(a * 47) + 8}%, transparent)`
                                    : undefined,
                                }}
                                title={`${c.averageHt.label} : ${c.averageHt.value === null ? "Donnée manquante" : formatFigure(c.averageHt)} · total ${c.ht.value === null ? "—" : formatFigure(c.ht)} · ${pluriel(c.tickets.value ?? 0, "ticket")} · ${c.averageHt.formula}`}
                                data-cell={`${w.weekday}-${h}`}
                              >
                                {c.averageHt.value === null ? "" : formatEURRond(Money.of(c.averageHt.value))}
                              </td>
                            );
                          })}
                          <td className="whitespace-nowrap pl-3 text-right text-xs">
                            <V f={w.averageHt} /> <span className="text-muted">({w.days.value} j)</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <Coverage f={d.heatmap.coverage} />
                </div>
              )}
            </Card>
          </PhoneFold>

          <PhoneFold label="Voir par service, serveur, table et canal" className="max-sm:mt-6">
            <div className="mt-6 grid gap-6">
              <GroupTable
                title="Par service"
                hint="Service du fichier, sinon déduit de l'heure et des horaires réglés (Ventes › Réglages)."
                g={d.services}
                first="Service"
                testId="services"
                daysLabel="Services"
              />
              {d.servers && (
                <p className="text-xs">
                  <Link
                    href={`/ventes/serveurs?${new URLSearchParams(base)}`}
                    className="inline-flex min-h-8 items-center rounded-btn border border-border bg-surface px-3 py-1.5 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                    data-testid="link-servers"
                  >
                    Serveurs reliés aux salariés : CA par heure travaillée et classement →
                  </Link>
                </p>
              )}
              {d.servers && (
                <GroupTable
                  title="Par serveur"
                  hint="Chiffres de gestion à partir de la colonne « serveur » de la caisse ; un ticket partagé compte pour chaque serveur."
                  g={d.servers}
                  first="Serveur"
                  testId="servers"
                  extra="server"
                />
              )}
              <Card data-section="tables">
                <CardTitle hint="Rotation = tickets de la table ÷ services où elle a servi (jour × service).">
                  Par table
                </CardTitle>
                {d.tables.rows.length === 0 ? (
                  <p className="text-sm text-muted">Donnée manquante : {d.tables.coverage.warnings[0]}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <p className="mb-2 text-sm">
                      Rotation moyenne :{" "}
                      <strong>
                        <V f={d.tables.rotation} />
                      </strong>{" "}
                      ticket par table et par service.
                    </p>
                    <PhoneTable className={`${tableClass} [&_th.text-right]:text-right [&_td]:whitespace-nowrap`}>
                      <thead>
                        <tr>
                          <th>Table</th>
                          <th className="text-right">CA HT</th>
                          <th className="text-right">Tickets</th>
                          <th className="text-right">Couverts</th>
                          <th className="text-right">Ticket moyen TTC</th>
                          <th className="text-right">Services occupés</th>
                          <th className="text-right">Rotation</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.tables.rows.map((r) => (
                          <tr key={r.key}>
                            <td>{r.label}</td>
                            <td className="text-right">
                              <V f={r.ht} />
                            </td>
                            <td className="text-right">
                              <V f={r.tickets} />
                            </td>
                            <td className="text-right">
                              <V f={r.covers} />
                            </td>
                            <td className="text-right">
                              <V f={r.averageTicketTtc} />
                            </td>
                            <td className="text-right">
                              <V f={r.occupations} />
                            </td>
                            <td className="text-right">
                              <V f={r.rotation} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </PhoneTable>
                    <MotsDuTableau
                      mots={{
                        "Services occupés":
                          "Le nombre de services (par exemple midi ou soir) où cette table a servi au moins une fois.",
                        Rotation:
                          "Le nombre de tickets par service sur cette table. 2 veut dire que la table a servi deux fois dans le service.",
                      }}
                    />
                    <Coverage f={d.tables.coverage} />
                  </div>
                )}
              </Card>
              <GroupTable title="Par canal" g={d.channels} first="Canal" testId="channels" />
            </div>
          </PhoneFold>
          <p className="mt-6 text-xs text-muted">
            <Badge tone="info">Gestion</Badge> Chiffres recalculés à partir des fichiers de caisse importés (
            {pluriel(d.lineCount.toLocaleString("fr-FR"), "ligne")}, dont {d.v2Lines.toLocaleString("fr-FR")} au format
            détaillé). Ce n&apos;est ni la comptabilité (Pennylane) ni la caisse officielle (Cashpad). Les jours de la
            semaine sont ceux de la date de service.
          </p>
        </>
      )}
    </>
  );
}
