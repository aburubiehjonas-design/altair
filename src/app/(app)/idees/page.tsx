import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { feedbackCounts, listFeedback } from "@/lib/services/core/feedback";
import { FEEDBACK_KINDS, FEEDBACK_STATUSES, moduleLabel, moduleOptions } from "@/lib/feedback/rules";
import { Alert, Card, EmptyState, Input, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { IdeasNav } from "./nav";
import { IdeaLink, KindBadge, StatusBadge, VoteButton, frDay } from "./ui";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Idées et suggestions" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export default async function IdeasPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const s = await requirePage("feedback.use");
  const status = one(sp.statut) ?? "ouvertes";
  const filters = {
    status,
    kind: one(sp.type),
    module: one(sp.module) || undefined,
    sort: one(sp.tri),
    q: one(sp.q) || undefined,
    mine: one(sp.miennes) === "1",
  };
  const [items, counts] = await Promise.all([
    listFeedback(s.ctx, filters as Parameters<typeof listFeedback>[1]),
    feedbackCounts(s.ctx),
  ]);
  const manage = hasPermission(s.ctx, "feedback.manage");
  const open = (["recue", "etude", "prevue", "en_cours"] as const).reduce((n, k) => n + (counts[k] ?? 0), 0);
  const tabs = [
    { code: "ouvertes", label: "En cours de discussion", n: open },
    ...FEEDBACK_STATUSES.map((x) => ({ code: x.code, label: x.label, n: counts[x.code] ?? 0 })),
    { code: "toutes", label: "Toutes", n: null },
  ];
  const qs = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({
      statut: status,
      type: filters.kind,
      module: filters.module,
      tri: filters.sort,
      q: filters.q,
      miennes: filters.mine ? "1" : undefined,
      ...patch,
    }))
      if (v) p.set(k, v);
    return `/idees?${p.toString()}`;
  };
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR avance avec vous"
        title="Idées et suggestions"
        description="Proposez ce qui vous ferait gagner du temps, signalez ce qui ne va pas, votez pour les idées des autres. Chaque idée reçoit une réponse et vous êtes prévenu quand elle est livrée."
        actions={
          <>
            <Link href="/idees/nouvelle" className={buttonClass()}>
              Proposer une idée
            </Link>
          </>
        }
      />
      <IdeasNav current="/idees" manage={manage} />
      {one(sp.supprimee) === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Idée supprimée, avec ses votes, ses commentaires et sa capture." />
        </div>
      )}
      <nav aria-label="Statuts" className="mb-4 flex flex-wrap gap-2">
        {tabs.map((t) => (
          <Link
            key={t.code}
            href={qs({ statut: t.code })}
            aria-current={status === t.code ? "page" : undefined}
            className={`inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation lg:h-8 ${status === t.code ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-muted hover:bg-surface-2 hover:text-fg"}`}
          >
            {t.label}
            {t.n !== null && <span className="ml-1 text-muted">{t.n}</span>}
          </Link>
        ))}
      </nav>
      <form action="/idees" className="mb-6 flex flex-wrap items-end gap-2 sm:[&>select]:w-auto">
        <input type="hidden" name="statut" value={status} />
        <div className="min-w-48 flex-1 max-sm:basis-full">
          <label htmlFor="q" className="sr-only">
            Rechercher
          </label>
          <Input id="q" name="q" defaultValue={filters.q ?? ""} placeholder="Rechercher une idée ou un n°" />
        </div>
        <Select name="type" defaultValue={filters.kind ?? ""} aria-label="Type">
          <option value="">Tous les types</option>
          {FEEDBACK_KINDS.map((k) => (
            <option key={k.code} value={k.code}>
              {k.label}
            </option>
          ))}
        </Select>
        <Select name="module" defaultValue={filters.module ?? ""} aria-label="Module">
          <option value="">Toutes les parties</option>
          {moduleOptions().map((m) => (
            <option key={m.slug} value={m.slug}>
              {m.label}
            </option>
          ))}
        </Select>
        <Select name="tri" defaultValue={filters.sort ?? "votes"} aria-label="Tri">
          <option value="votes">Les plus soutenues</option>
          <option value="recentes">Les plus récentes</option>
        </Select>
        <label className="flex h-10 items-center gap-2 px-1 text-sm font-medium text-fg">
          <input
            type="checkbox"
            className="h-5 w-5 shrink-0 appearance-none rounded-md border-2 border-border-strong bg-field checked:border-accent checked:bg-accent checked:shadow-[inset_0_0_0_3px_var(--field)]"
            name="miennes"
            value="1"
            defaultChecked={filters.mine}
          />{" "}
          Celles que je suis
        </label>
        <button type="submit" className={buttonClass("secondary")}>
          Filtrer
        </button>
      </form>
      {!items.length ? (
        <EmptyState
          title={
            filters.q || filters.kind || filters.module || filters.mine
              ? "Aucune idée ne correspond"
              : "Aucune idée pour l'instant"
          }
          action={
            <Link href="/idees/nouvelle" className={buttonClass()}>
              Proposer la première
            </Link>
          }
        >
          Une fonction qui manque, un écran pas pratique, un calcul faux : tout est bon à prendre.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {items.map((it) => (
            <li key={it.id}>
              <Card className="flex items-start gap-4">
                <VoteButton id={it.id} votes={it.votes} voted={it.myVote} disabled={it.kind === "probleme"} />
                <div className="min-w-0 flex-1">
                  <IdeaLink id={it.id} number={it.number} title={it.title} />
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                    <StatusBadge status={it.status} />
                    <KindBadge kind={it.kind} />
                    <span>{moduleLabel(it.module)}</span>
                    <span>·</span>
                    <span>
                      {it.authorName}, le {frDay(it.createdAt)}
                    </span>
                    {it.comments > 0 && (
                      <>
                        <span>·</span>
                        <span>{pluriel(it.comments, "commentaire")}</span>
                      </>
                    )}
                  </div>
                  {it.statusNote && (
                    <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-muted">{it.statusNote}</p>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
