import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { FilterChips } from "@/components/ui/filter-chips";
import { Pager } from "@/components/ui/pager";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { OPERATIONS_PAGE, listOperations, type OperationFilter } from "@/lib/services/finance/bank-operations";
import { NeverReadAlert } from "@/components/finance/never-read";
import { neverReadInPennylane } from "@/lib/services/finance/pennylane-commun";
import { loadScope } from "../../scope-data";
import { pageParam, param } from "@/lib/web/params";

export const metadata: Metadata = { title: "Opérations" };
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const one = param;

/** Opérations bancaires lues dans Pennylane : celles à justifier d'abord (lot 3 « Pennylane dans ALTAIR »). */
export default async function MovementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("bank.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishmentIds[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const filter: OperationFilter = one(sp.voir) === "toutes" ? "toutes" : "a_justifier";
  const q = one(sp.q).slice(0, 60);
  const list = await listOperations(s.ctx, est, { filter, q, page: pageParam(sp.p) });
  // La page n'exige que « bank.view » : sans « finance.view », le message d'absence reste neutre.
  const unknown = hasPermission(s.ctx, "finance.view") && (await neverReadInPennylane(s.ctx, [est])).length > 0;
  const href = (o: Record<string, string>) =>
    `/banque/mouvements?${new URLSearchParams(Object.fromEntries(Object.entries({ e: est, voir: filter, q, ...o }).filter(([, v]) => v)))}`;
  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Opérations"
        description="La banque lue dans Pennylane."
        actions={
          <EstablishmentPicker
            action="/banque/mouvements"
            establishments={scope.establishments}
            selected={est}
            keep={{ voir: filter }}
          />
        }
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <FilterChips
          label="Opérations"
          active={filter}
          items={[
            {
              key: "a_justifier",
              label: "À justifier",
              count: unknown ? undefined : list.toJustify,
              href: href({ voir: "a_justifier", p: "" }),
            },
            { key: "toutes", label: "Toutes", href: href({ voir: "toutes", p: "" }) },
          ]}
        />
        <form method="get" className="flex gap-2">
          <input type="hidden" name="e" value={est} />
          <input type="hidden" name="voir" value={filter} />
          <input
            name="q"
            defaultValue={q}
            placeholder="Rechercher"
            aria-label="Rechercher une opération"
            className="h-10 w-48 rounded-lg border border-border bg-surface px-3 text-sm"
          />
        </form>
      </div>
      <NeverReadAlert names={unknown ? [est] : []} all what="les opérations" canConnect />
      {list.rows.length ? (
        <Card className="p-0">
          <ul className="divide-y divide-border/70">
            {list.rows.map((r) => {
              const m = r.amount ? Money.of(r.amount) : null;
              return (
                <li key={r.id}>
                  <Link
                    href={`/banque/mouvements/${r.id}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface-2"
                    data-operation={r.id}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-fg">{r.label ?? "Opération"}</p>
                      <p className="truncate text-xs text-muted">
                        {day(r.date)}
                        {r.categories.length ? ` · ${r.categories.join(", ")}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {r.toJustify && <Badge tone="warning">À justifier</Badge>}
                      <span
                        className={`num text-sm font-semibold ${m && !m.isNegative() ? "text-success" : "text-fg"}`}
                      >
                        {m ? formatEUR(m) : "Donnée manquante"}
                      </span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : unknown ? null : (
        <EmptyState
          title={
            q ? `Aucune opération pour « ${q} »` : filter === "a_justifier" ? "Rien à justifier" : "Aucune opération"
          }
        >
          {q
            ? "Essayez un seul mot du libellé, ou regardez « Toutes »."
            : filter === "a_justifier"
              ? "Toutes les opérations qui demandent une facture en ont une."
              : "Les opérations arrivent de Pennylane à la prochaine lecture."}
        </EmptyState>
      )}
      <Pager
        className="mt-4"
        page={list.page}
        pages={Math.max(1, Math.ceil(list.total / OPERATIONS_PAGE))}
        href={(n) => href({ p: n > 1 ? String(n) : "" })}
      />
    </>
  );
}
