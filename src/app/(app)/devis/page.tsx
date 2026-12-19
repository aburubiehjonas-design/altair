import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { eventKindLabel, quoteStatusLabel } from "@/lib/quotes/rules";
import { QUOTE_FILTERS, listQuotes } from "@/lib/services/finance/quotes";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { STATUS_TONE, frDay } from "@/lib/quotes/affichage";

export const metadata: Metadata = { title: "Devis" };
const LABEL: Record<string, string> = {
  tous: "Tous",
  en_cours: "En cours",
  brouillon: "Brouillons",
  envoye: "Envoyés",
  accepte: "Acceptés",
  refuse: "Refusés",
  expire: "Expirés",
  annule: "Annulés",
};
const eur = (v: string) => formatEUR(Money.of(v));

export default async function QuotesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("quotes.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const filter = QUOTE_FILTERS.find((f) => f === sp.f) ?? "en_cours";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const today = todayParis();
  const manage = hasPermission(s.ctx, "quotes.manage");
  const list = await listQuotes(s.ctx, { selection: scope.selection, filter, q }, today);
  const pill = (on: boolean) =>
    `inline-flex h-10 shrink-0 items-center rounded-full border px-3.5 text-xs lg:h-8 ${on ? "border-transparent bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-muted hover:border-border-strong hover:text-fg"}`;
  const link = (o: Record<string, string>) =>
    `/devis?${new URLSearchParams({ ...(q ? { q } : {}), f: filter, ...(sp.e ? { e: String(sp.e) } : {}), ...o })}`;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Commercial"
        title="Devis"
        description="Privatisations, repas de groupe, séminaires : devis en PDF, envoyés par e-mail, acceptés en ligne par le client."
        actions={
          manage ? (
            <Link
              href="/devis/nouveau"
              className="inline-flex h-11 items-center gap-1.5 rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong lg:h-10"
            >
              <Plus className="h-4 w-4" aria-hidden />
              Nouveau devis
            </Link>
          ) : undefined
        }
      />
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card>
          <p className="text-meta font-medium text-muted">En attente de réponse</p>
          <p className="num mt-2.5 text-h2 font-bold leading-none tracking-[-0.035em] text-fg">
            {eur(list.stats.pending)}
          </p>
          <p className="mt-2 text-xs text-muted">{list.stats.pendingCount} devis envoyé(s), TTC</p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Acceptés ce mois-ci</p>
          <p className="num mt-2.5 text-h2 font-bold leading-none tracking-[-0.035em] text-success">
            {eur(list.stats.accepted)}
          </p>
          <p className="mt-2 text-xs text-muted">{list.stats.acceptedCount} devis, TTC</p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Acomptes à recevoir</p>
          <p className="num mt-2.5 text-h2 font-bold leading-none tracking-[-0.035em] text-fg">
            {list.stats.depositsDue}
          </p>
          <p className="mt-2 text-xs text-muted">devis accepté(s) sans acompte noté</p>
        </Card>
      </div>
      <form method="get" action="/devis" className="mb-4 flex gap-2">
        <input type="hidden" name="f" value={filter} />
        <input
          name="q"
          defaultValue={q}
          placeholder="Client, numéro ou objet…"
          aria-label="Rechercher un devis"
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
        {QUOTE_FILTERS.map((f) => (
          <Link
            key={f}
            href={link({ f })}
            aria-current={f === filter ? "page" : undefined}
            className={pill(f === filter)}
          >
            {LABEL[f]}
          </Link>
        ))}
      </nav>
      {list.rows.length === 0 ? (
        <EmptyState
          title={q || filter !== "en_cours" ? "Aucun devis trouvé" : "Aucun devis en cours"}
          action={
            manage ? (
              <Link href="/devis/nouveau" className="text-sm text-accent hover:underline">
                Créer un devis
              </Link>
            ) : undefined
          }
        >
          Un devis se prépare en quelques minutes : menus, boissons, privatisation, acompte. Le client le reçoit par
          e-mail et l&apos;accepte en ligne.
        </EmptyState>
      ) : (
        <Card className="overflow-hidden p-0!">
          <ul className="divide-y divide-border">
            {list.rows.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/devis/${r.id}`}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3.5 transition-colors hover:bg-surface-2/50"
                  data-quote={r.number}
                >
                  <span className="min-w-0 basis-full sm:flex-1 sm:basis-0">
                    <span className="block font-medium sm:truncate">
                      {r.clientCompany ? `${r.clientCompany} · ` : ""}
                      {r.clientName}
                    </span>
                    <span className="block text-xs text-muted sm:truncate">
                      {r.number} · {r.title} · {eventKindLabel(r.eventKind)}
                      {r.eventDate ? ` le ${frDay(r.eventDate)}` : ""}
                      {r.guests ? ` · ${r.guests} pers.` : ""}
                      {scope.selection === "all" ? ` · ${r.establishment}` : ""}
                    </span>
                  </span>
                  <span className="num font-semibold">{eur(r.totalTtc)}</span>
                  <Badge tone={STATUS_TONE[r.expired ? "expire" : r.status] ?? "neutral"}>
                    {quoteStatusLabel(r.status, r.expired)}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
