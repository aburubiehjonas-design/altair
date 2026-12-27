import { PhoneTable, hideIfEmpty } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { CHANNEL_LABELS, Money, TICKET_FLAG_LABEL, formatEUR, type TicketFlag, type TicketSort } from "@/lib/finance";
import { listTickets } from "@/lib/services/finance/sales-detail";
import { SalesVolumeError } from "@/lib/services/finance/sales";
import { Alert, Badge, Card, EmptyState, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { DetailFilterForm, detailQuery, parseDetailFilters } from "../detail-filters";
import { pluriel } from "@/lib/format/pluriel";
import { PhoneMore } from "@/components/ui/phone-more";
import { connu } from "@/lib/format/dictionnaire";

export const metadata: Metadata = { title: "Tickets de caisse" };

const fmtDay = (d: string) => d.split("-").reverse().join("/");
const eur = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));
const SORTS: Record<TicketSort, string> = {
  recent: "Plus récents",
  amount_desc: "Montant décroissant",
  amount_asc: "Montant croissant",
  discount: "Remises et offerts",
};
const FLAGS: TicketFlag[] = ["refund", "zero_total", "comp", "discount", "payment_gap", "multi_server"];

export default async function TicketsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("sales.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { salesDays: true });
  const filters = parseDetailFilters(sp);
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const search = one(sp.q).slice(0, 80);
  const sort = (connu(SORTS, one(sp.tri)) ? one(sp.tri) : "recent") as TicketSort;
  const flag = (FLAGS as string[]).includes(one(sp.signal)) ? (one(sp.signal) as TicketFlag) : null;
  const page = Math.max(1, Number.parseInt(one(sp.page) || "1", 10) || 1);
  const loaded = await listTickets(s.ctx, scope.establishmentIds, scope.period, {
    ...filters,
    search,
    sort,
    flag,
    page,
    pageSize: 50,
  }).catch((e: unknown) => {
    if (e instanceof SalesVolumeError) return e;
    throw e;
  });
  if (loaded instanceof SalesVolumeError)
    return (
      <>
        <PageHeader eyebrow="ALTAIR Ventes" title="Tickets de caisse" />
        <div data-sales-volume>
          <Alert tone="warning" title="Période trop volumineuse">
            {loaded.message}
          </Alert>
        </div>
      </>
    );
  const res = loaded;
  const estName = new Map(scope.establishments.map((e) => [e.id, e.name]));
  const base = { e: scope.selection, from: scope.period.from, to: scope.period.to };
  const q = (extra: Record<string, string | null>) =>
    detailQuery(base, filters, { q: search || null, tri: sort, signal: flag, ...extra });
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Ventes"
        title="Tickets de caisse"
        description="Chaque ticket importé avec ses articles et ses paiements. Recherche par numéro, produit ou code article. Lecture seule : les tickets officiels restent dans la caisse (Cashpad)."
        actions={
          <span className="flex flex-wrap gap-2">
            <Link href={`/ventes/analyse?${detailQuery(base, filters)}`} className={buttonClass("secondary", "sm")}>
              Ventes détaillées
            </Link>
            <LienIci href="/ventes" className={buttonClass("secondary", "sm")}>
              Importer
            </LienIci>
          </span>
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      <DetailFilterForm
        action="/ventes/tickets"
        establishments={scope.establishments}
        selection={scope.selection}
        period={scope.period}
        filters={res.withServerDetail ? filters : { ...filters, server: null }}
        options={res.options}
      >
        <div>
          <label htmlFor="t-q" className="mb-1.5 block text-meta font-medium text-fg">
            Rechercher
          </label>
          <input
            id="t-q"
            name="q"
            defaultValue={search}
            placeholder="N° de ticket, produit…"
            maxLength={80}
            className="h-10 w-full rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs placeholder:text-muted sm:w-48"
          />
        </div>
        <div>
          <label htmlFor="t-signal" className="mb-1.5 block text-meta font-medium text-fg">
            À vérifier
          </label>
          <select
            id="t-signal"
            name="signal"
            defaultValue={flag ?? ""}
            className="h-10 w-full rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs sm:w-auto sm:max-w-56"
          >
            <option value="">Tous les tickets</option>
            {FLAGS.map((f) => (
              <option key={f} value={f}>
                {TICKET_FLAG_LABEL[f]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="t-tri" className="mb-1.5 block text-meta font-medium text-fg">
            Tri
          </label>
          <select
            id="t-tri"
            name="tri"
            defaultValue={sort}
            className="h-10 w-full rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs sm:w-auto"
          >
            {(Object.keys(SORTS) as TicketSort[]).map((k) => (
              <option key={k} value={k}>
                {SORTS[k]}
              </option>
            ))}
          </select>
        </div>
      </DetailFilterForm>
      <Card>
        {res.total === 0 ? (
          <EmptyState title="Aucun ticket ne correspond">
            Élargissez les dates ou retirez un filtre. Vérifiez aussi que les ventes de ces jours sont bien arrivées.
          </EmptyState>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted" data-ticket-total={res.total}>
              {pluriel(res.total.toLocaleString("fr-FR"), "ticket")}
              {res.isDemo && (
                <Badge tone="demo" className="ml-2">
                  DÉMO
                </Badge>
              )}
            </p>
            <PhoneMore count={res.rows.length}>
              <div className="overflow-x-auto">
                <PhoneTable roomy className={`${tableClass} [&_th.text-right]:text-right`}>
                  <thead>
                    <tr>
                      <th>Ticket</th>
                      <th>Date</th>
                      <th>Heure</th>
                      {scope.establishmentIds.length > 1 && <th>Établissement</th>}
                      <th>Service</th>
                      {res.withServerDetail && <th>Serveur</th>}
                      <th>Table</th>
                      <th>Canal</th>
                      <th className="text-right">Couverts</th>
                      <th className="text-right">Articles</th>
                      <th className="text-right">Total TTC</th>
                      <th>Paiement</th>
                      <th>À vérifier</th>
                    </tr>
                  </thead>
                  <tbody>
                    {res.rows.map((t) => (
                      <tr key={t.key} data-ticket={t.ticketRef}>
                        <td>
                          <Link
                            className="whitespace-nowrap font-medium text-accent hover:underline"
                            href={`/ventes/tickets/detail?${new URLSearchParams({ e: t.establishmentId, d: t.businessDate, ref: t.ticketRef })}`}
                          >
                            {t.ticketRef}
                          </Link>
                        </td>
                        <td className="num whitespace-nowrap">{fmtDay(t.businessDate)}</td>
                        <td className={`num ${hideIfEmpty(t.time)}`}>{t.time ?? "—"}</td>
                        {scope.establishmentIds.length > 1 && (
                          <td className="text-xs">{estName.get(t.establishmentId)}</td>
                        )}
                        <td className={`text-xs ${hideIfEmpty(t.service)}`}>{t.service ?? "—"}</td>
                        {res.withServerDetail && (
                          <td className={`text-xs ${hideIfEmpty(t.servers.join())}`}>{t.servers.join(", ") || "—"}</td>
                        )}
                        <td className={`text-xs ${hideIfEmpty(t.table)}`}>{t.table ?? "—"}</td>
                        <td className={`text-xs ${hideIfEmpty(t.channel)}`}>
                          {t.channel ? (CHANNEL_LABELS[t.channel] ?? t.channel) : "—"}
                        </td>
                        <td className={`num text-right ${hideIfEmpty(t.covers)}`}>{t.covers ?? "—"}</td>
                        <td className={`num text-right ${hideIfEmpty(t.items)}`}>
                          {t.items ? t.items.replace(/\.?0+$/, "").replace(".", ",") : "—"}
                        </td>
                        <td className="num text-right">{eur(t.ttc)}</td>
                        <td className={`text-xs ${hideIfEmpty(t.payments.length > 0 || t.lineMethods.length > 0)}`}>
                          {t.payments.length
                            ? t.payments.map((p) => p.method).join(" + ")
                            : t.lineMethods.join(", ") || "—"}
                        </td>
                        <td className={`[grid-column:1/-1] ${hideIfEmpty(t.flags.some((f) => f !== "v1"))}`}>
                          {t.flags
                            .filter((f) => f !== "v1")
                            .map((f) => (
                              <Badge
                                key={f}
                                tone={f === "refund" || f === "payment_gap" ? "warning" : "neutral"}
                                className="mr-1"
                              >
                                {TICKET_FLAG_LABEL[f]}
                              </Badge>
                            ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </PhoneTable>
              </div>
            </PhoneMore>
            {res.pages > 1 && (
              <nav className="mt-3 flex items-center gap-2 text-sm" aria-label="Pages">
                {res.page > 1 && (
                  <Link
                    className={buttonClass("secondary", "sm")}
                    href={`/ventes/tickets?${q({ page: String(res.page - 1) })}`}
                  >
                    Précédente
                  </Link>
                )}
                <span className="text-muted">
                  Page {res.page} sur {res.pages}
                </span>
                {res.page < res.pages && (
                  <Link
                    className={buttonClass("secondary", "sm")}
                    href={`/ventes/tickets?${q({ page: String(res.page + 1) })}`}
                  >
                    Suivante
                  </Link>
                )}
              </nav>
            )}
          </>
        )}
      </Card>
      <p className="mt-4 text-xs text-muted">
        « À vérifier » signale un fait du fichier (ligne négative, remise, offert, paiements différents du total), sans
        jugement : à contrôler dans la caisse officielle.
      </p>
    </>
  );
}
