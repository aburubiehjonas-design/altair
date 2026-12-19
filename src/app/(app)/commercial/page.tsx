import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { eventKindLabel } from "@/lib/quotes/rules";
import { LEAD_STAGES, OPEN_STAGES, stageLabel } from "@/lib/commercial/rules";
import { listLeads, type LeadFilter } from "@/lib/services/marketing/commercial";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { frDay } from "@/lib/quotes/affichage";
import { STAGE_TONE } from "./ui";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Commercial" };
const FILTERS: { code: LeadFilter; label: string }[] = [
  { code: "en_cours", label: "En cours" },
  { code: "a_relancer", label: "À relancer" },
  { code: "encaissements", label: "Encaissements à vérifier" },
  { code: "gagnes", label: "Gagnées" },
  { code: "perdus", label: "Perdues" },
  { code: "tous", label: "Toutes" },
];
const eur = (v: string) => formatEUR(Money.of(v));

function PaymentBadge({
  lead,
}: {
  lead: { paymentFollowUp: boolean; pendingDeposit: boolean; eventReachedWithPendingDeposit: boolean };
}) {
  if (!lead.paymentFollowUp) return null;
  if (lead.eventReachedWithPendingDeposit) return <Badge tone="danger">Acompte à vérifier · date atteinte</Badge>;
  return lead.pendingDeposit ? (
    <Badge tone="warning">Acompte à vérifier</Badge>
  ) : (
    <Badge tone="info">Paiement à rapprocher</Badge>
  );
}

export default async function CommercialPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("quotes.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const filter = FILTERS.find((f) => f.code === sp.f)?.code ?? "en_cours";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const today = todayParis();
  const manage = hasPermission(s.ctx, "quotes.manage");
  const list = await listLeads(s.ctx, { selection: scope.selection, filter, q }, today);
  const st = list.stats;
  const pill = (on: boolean) =>
    `inline-flex h-10 shrink-0 items-center rounded-full border px-3.5 text-xs lg:h-8 ${on ? "border-transparent bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-muted hover:border-border-strong hover:text-fg"}`;
  const columns = sp.vue === "colonnes";
  const link = (o: Record<string, string>) =>
    `/commercial?${new URLSearchParams({ ...(q ? { q } : {}), f: filter, ...(sp.e ? { e: String(sp.e) } : {}), ...(columns ? { vue: "colonnes" } : {}), ...o })}`;
  const hasBudget = !Money.of(st.openBudgetTtc).isZero();
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Commercial"
        title="Demandes commerciales"
        description="Groupes, privatisations, séminaires et traiteur : chaque demande suivie de l'appel au devis accepté, avec ses relances."
        actions={
          manage ? (
            <Link
              href="/commercial/nouveau"
              className="inline-flex h-11 items-center gap-1.5 rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong lg:h-10"
            >
              <Plus className="h-4 w-4" aria-hidden />
              Nouvelle demande
            </Link>
          ) : undefined
        }
      />
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card>
          <p className="text-meta font-medium text-muted">Demandes en cours</p>
          <p className="num mt-2.5 text-xl font-bold leading-none tracking-[-0.035em] sm:text-h2 text-fg">
            {st.openCount}
          </p>
          <p className="mt-2 text-xs text-muted">
            {list.due ? `${list.due} à relancer aujourd'hui ou en retard` : "aucune relance en retard"}
          </p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Devis en attente</p>
          <p className="num mt-2.5 text-xl font-bold leading-none tracking-[-0.035em] sm:text-h2 text-fg">
            {eur(st.openQuotedTtc)}
          </p>
          <p className="mt-2 text-xs text-muted">
            TTC{hasBudget ? ` · + ${eur(st.openBudgetTtc)} de budgets annoncés (estimation)` : ""}
          </p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Signé sur 12 mois</p>
          <p className="num mt-2.5 text-xl font-bold leading-none tracking-[-0.035em] sm:text-h2 text-success">
            {eur(st.wonTtc)}
          </p>
          <p className="mt-2 text-xs text-muted">devis acceptés, TTC · {pluriel(st.wonCount, "demande")}</p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Taux de transformation</p>
          <p className="num mt-2.5 text-xl font-bold leading-none tracking-[-0.035em] sm:text-h2 text-fg">
            {st.conversionPct === null ? "Donnée manquante" : `${st.conversionPct} %`}
          </p>
          <p className="mt-2 text-xs text-muted">
            {pluriel(st.wonCount, "gagnée")}, {pluriel(st.lostCount, "perdue")}
          </p>
        </Card>
      </div>
      <form method="get" action="/commercial" className="mb-4 flex gap-2">
        <input type="hidden" name="f" value={filter} />
        {scope.selection !== "all" && <input type="hidden" name="e" value={scope.selection} />}
        {columns && <input type="hidden" name="vue" value="colonnes" />}
        <input
          name="q"
          defaultValue={q}
          placeholder="Objet, contact ou société…"
          aria-label="Rechercher une demande"
          className="h-11 min-w-0 flex-1 rounded-btn border border-border px-3 text-base text-fg lg:h-10 lg:text-sm sm:max-w-sm"
        />
        <button
          type="submit"
          className="h-11 rounded-btn border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 px-4 text-sm font-semibold lg:h-10"
        >
          Rechercher
        </button>
      </form>
      <nav aria-label="Filtres" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:px-0">
        {FILTERS.map((f) => {
          const count = f.code === "a_relancer" ? list.due : f.code === "encaissements" ? list.paymentFollowUps : 0;
          return (
            <Link
              key={f.code}
              href={link({ f: f.code })}
              aria-current={f.code === filter ? "page" : undefined}
              className={pill(f.code === filter)}
            >
              {f.label}
              {count > 0 ? ` (${count})` : ""}
            </Link>
          );
        })}
        <span className="ml-auto flex shrink-0 gap-2" aria-label="Affichage">
          <Link href={link({ vue: "liste" })} aria-current={!columns ? "page" : undefined} className={pill(!columns)}>
            Liste
          </Link>
          <Link href={link({ vue: "colonnes" })} aria-current={columns ? "page" : undefined} className={pill(columns)}>
            Colonnes
          </Link>
        </span>
      </nav>
      {filter === "encaissements" && (
        <p className="mb-4 text-sm text-muted">
          Demandes avec un devis accepté, quelle que soit leur étape commerciale. Le paiement se vérifie dans Pennylane.
        </p>
      )}
      {list.leads.length === 0 ? (
        <EmptyState
          title={q || filter !== "en_cours" ? "Aucune demande trouvée" : "Aucune demande en cours"}
          action={
            manage ? (
              <Link href="/commercial/nouveau" className="text-sm text-accent hover:underline">
                Noter une demande
              </Link>
            ) : undefined
          }
        >
          Notez chaque demande de groupe dès le premier contact : date, nombre de personnes, budget, prochaine relance.
          Le devis se crée ensuite depuis la demande.
        </EmptyState>
      ) : columns ? (
        <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2 lg:mx-0 lg:px-0" data-kanban>
          {LEAD_STAGES.filter((g) => OPEN_STAGES.includes(g.code) || list.leads.some((l) => l.stage === g.code)).map(
            (g) => {
              const items = list.leads.filter((l) => l.stage === g.code);
              return (
                <section
                  key={g.code}
                  aria-label={g.label}
                  className="w-72 shrink-0 rounded-2xl border border-border bg-surface-2/60 p-3"
                >
                  <h2 className="mb-3 flex items-center justify-between px-1 text-meta font-semibold text-fg">
                    {g.label}
                    <Badge tone={STAGE_TONE[g.code] ?? "neutral"}>{items.length}</Badge>
                  </h2>
                  <ul className="space-y-2">
                    {items.map((l) => (
                      <li key={l.id}>
                        <Link
                          href={`/commercial/${l.id}`}
                          className="lift block rounded-xl border border-border bg-surface p-3 shadow-xs hover:border-border-strong"
                          data-lead={l.title}
                        >
                          <span className="block truncate text-sm font-medium">{l.title}</span>
                          <span className="block truncate text-xs text-muted">
                            {l.contactName}
                            {l.eventDate ? ` · ${frDay(l.eventDate)}` : ""}
                            {l.guests ? ` · ${l.guests} pers.` : ""}
                          </span>
                          {l.quotes[0] ? (
                            <span className="num mt-1 block text-sm font-semibold">{eur(l.quotes[0].totalTtc)}</span>
                          ) : l.budgetTtc ? (
                            <span
                              className="num mt-1 block text-xs text-muted"
                              title="Budget annoncé par le client, pas un devis"
                            >
                              ≈ {eur(l.budgetTtc)}
                            </span>
                          ) : null}
                          {l.paymentFollowUp && (
                            <span className="mt-1 block">
                              <PaymentBadge lead={l} />
                            </span>
                          )}
                          {l.nextActionOn && (l.overdue || l.due) && (
                            <span
                              className={`mt-1 block text-xs font-medium ${l.overdue ? "text-danger" : "text-warning"}`}
                            >
                              {l.overdue ? "Relance en retard" : "À relancer aujourd'hui"}
                            </span>
                          )}
                        </Link>
                      </li>
                    ))}
                    {!items.length && <li className="px-1 py-2 text-xs text-muted">Aucune demande</li>}
                  </ul>
                </section>
              );
            },
          )}
        </div>
      ) : (
        <Card className="overflow-hidden p-0!">
          <ul className="divide-y divide-border">
            {list.leads.map((l) => {
              const quote = l.quotes[0];
              return (
                <li key={l.id}>
                  <Link
                    href={`/commercial/${l.id}`}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-3.5 transition-colors hover:bg-surface-2/50 sm:px-6"
                    data-lead={l.title}
                  >
                    <span className="min-w-0 grow basis-full sm:basis-0">
                      <span className="block truncate font-medium">{l.title}</span>
                      <span className="block truncate text-xs text-muted">
                        {l.company ? `${l.company} · ` : ""}
                        {l.contactName}
                        {l.eventKind ? ` · ${eventKindLabel(l.eventKind)}` : ""}
                        {l.eventDate ? ` le ${frDay(l.eventDate)}` : ""}
                        {l.guests ? ` · ${l.guests} pers.` : ""}
                        {scope.selection === "all" ? ` · ${l.establishmentName}` : ""}
                      </span>
                      {l.nextActionOn && l.stage !== "gagne" && l.stage !== "perdu" && (
                        <span
                          className={`block truncate text-xs ${l.overdue ? "font-medium text-danger" : l.due ? "font-medium text-warning" : "text-muted"}`}
                        >
                          {l.overdue ? "Relance en retard" : l.due ? "À relancer aujourd'hui" : "Relance"} :{" "}
                          {frDay(l.nextActionOn)}
                          {l.nextAction ? ` · ${l.nextAction}` : ""}
                        </span>
                      )}
                    </span>
                    {quote ? (
                      <span className="num font-semibold">{eur(quote.totalTtc)}</span>
                    ) : l.budgetTtc ? (
                      <span className="num text-sm text-muted" title="Budget annoncé par le client, pas un devis">
                        ≈ {eur(l.budgetTtc)}
                      </span>
                    ) : null}
                    <PaymentBadge lead={l} />
                    <Badge tone={STAGE_TONE[l.stage] ?? "neutral"}>{stageLabel(l.stage)}</Badge>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </>
  );
}
