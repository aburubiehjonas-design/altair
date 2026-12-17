import type { Metadata } from "next";
import Link from "next/link";
import { Check, FileText, Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { DOC_CATEGORIES, docCategoryLabel, dueLabel, noticeLabel, sensitivityLabel } from "@/lib/business-docs/rules";
import { listDocuments } from "@/lib/services/finance/business-docs";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, EmptyState, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { CHECKLIST_DISCLAIMER, SLOT_STATE_LABEL, SLOT_STATE_TONE } from "@/lib/business-docs/checklist";
import { checklistBoard } from "@/lib/services/compliance/document-checklist";
import { SlotDrop } from "./slot-drop";
import { loadScope } from "../scope-data";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Documents et échéances" };
const TONE = { expired: "danger", soon: "warning", ok: "success", none: "neutral" } as const;
const fr = (iso: string) => iso.split("-").reverse().join("/");

export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("documents.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const cat = typeof sp.c === "string" && DOC_CATEGORIES.some((c) => c.code === sp.c) ? sp.c : null;
  const archived = sp.archives === "1";
  const today = todayParis();
  const manage = hasPermission(s.ctx, "documents.manage");
  const list = await listDocuments(s.ctx, { selection: scope.selection, category: cat, archived }, today);
  const singleId =
    scope.selection !== "all"
      ? scope.selection
      : scope.establishments.length === 1
        ? scope.establishments[0]!.id
        : null;
  const board = singleId && !archived && !cat ? await checklistBoard(s.ctx, singleId, today) : null;
  const annual = Money.sum(list.rows.filter((r) => r.annualCost).map((r) => Money.of(r.annualCost!)));
  const pill = (on: boolean) =>
    `inline-flex h-10 shrink-0 items-center rounded-full border px-3 text-xs lg:h-8 ${on ? "border-transparent bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-muted hover:border-border-strong hover:text-fg"}`;
  const link = (o: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({
      c: cat,
      archives: archived ? "1" : null,
      e: typeof sp.e === "string" ? sp.e : null,
      ...o,
    }))
      if (v) p.set(k, v);
    return `/documents?${p}`;
  };
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Documents"
        title="Documents et échéances"
        description="Assurances, bail, licences, contrôles réglementaires, contrats : tout est rangé, et ALTAIR vous prévient avant chaque échéance."
        actions={
          manage ? (
            <Link
              href="/documents/nouveau"
              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong lg:h-10"
            >
              <Plus className="h-4 w-4" aria-hidden />
              Ajouter un document
            </Link>
          ) : undefined
        }
      />
      {list.hidden > 0 && (
        <p className="mb-3 text-xs text-muted" data-hidden-docs>
          {pluriel(list.hidden, "document")} à accès restreint non affiché(s) (banque, impôts…) : réservés à la
          direction et au comptable.
        </p>
      )}
      {!archived && (list.counts.expired > 0 || list.counts.soon > 0) && (
        <div className="mb-4">
          <Alert
            tone={list.counts.expired ? "danger" : "warning"}
            title={[
              list.counts.expired ? `${pluriel(list.counts.expired, "échéance dépassée")}` : null,
              list.counts.soon ? `${pluriel(list.counts.soon, "échéance proche")}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          >
            Renouvelez le document (nouvelle échéance et nouveau fichier) depuis sa fiche : l&apos;ancienne version
            reste dans l&apos;historique.
          </Alert>
        </div>
      )}
      {!archived &&
        !cat &&
        (board ? (
          <section className="mb-8" data-testid="pieces">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-lead font-bold text-fg">
                  Pièces de l&apos;établissement
                  {scope.establishments.length > 1 ? ` · ${board.establishment.name}` : ""}
                </h2>
                <p className="text-sm text-muted">
                  Déposez chaque fichier sur sa ligne : il est rangé, son échéance est lue quand elle est écrite dans le
                  PDF, et il apparaît dans Conformité.
                </p>
              </div>
              <div className="min-w-48 text-right">
                <p className="text-sm font-semibold" data-testid="pieces-count">
                  {board.counts.fourni} / {board.counts.total} pièces fournies
                </p>
                <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-surface-3" aria-hidden>
                  <div
                    className="h-full rounded-full bg-accent"
                    style={{
                      width: `${board.counts.total ? Math.round((board.counts.fourni * 100) / board.counts.total) : 0}%`,
                    }}
                  />
                </div>
                {(board.counts.echu > 0 || board.counts.bientot > 0) && (
                  <p className="mt-1 text-xs text-warning">
                    {[
                      board.counts.echu ? `${pluriel(board.counts.echu, "échue")}` : null,
                      board.counts.bientot ? `${board.counts.bientot} à renouveler bientôt` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
              </div>
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              {board.groups.map((g) => (
                <Card key={g.code} className="overflow-hidden p-0!">
                  <h3 className="border-b border-border bg-surface-2/70 px-5 py-2.5 text-xs font-semibold text-muted">
                    {g.label}
                  </h3>
                  <ul className="divide-y divide-border">
                    {g.slots.map(({ slot, doc, state, readable }) => (
                      <li
                        key={slot.code}
                        className="flex flex-wrap items-center gap-3 px-5 py-3"
                        data-slot={slot.code}
                        data-state={state}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-fg">{slot.label}</p>
                          <p className="text-xs text-muted">
                            {doc ? (
                              <>
                                {doc.expiresOn ? `Échéance le ${fr(doc.expiresOn)}` : "Sans échéance"} ·{" "}
                                <Link href={`/documents/${doc.id}`} className="text-accent hover:underline">
                                  Voir ou corriger
                                </Link>
                              </>
                            ) : (
                              slot.hint
                            )}
                          </p>
                          <span className="mt-1 inline-flex">
                            <Badge tone={SLOT_STATE_TONE[state]}>{SLOT_STATE_LABEL[state]}</Badge>
                          </span>
                        </div>
                        {slot.generated ? (
                          <Link
                            href={slot.generated.href}
                            className="inline-flex h-11 items-center justify-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 sm:h-9"
                          >
                            {slot.generated.label}
                          </Link>
                        ) : !readable ? (
                          <span className="text-xs text-muted">Réservé à la direction et au comptable</span>
                        ) : manage ? (
                          <SlotDrop
                            establishmentId={board.establishment.id}
                            slot={slot.code}
                            label={slot.label}
                            filled={!!doc}
                          />
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </Card>
              ))}
            </div>
            <p className="mt-3 text-xs text-muted">{CHECKLIST_DISCLAIMER}</p>
          </section>
        ) : (
          scope.establishments.length > 1 && (
            <Card className="mb-6" data-testid="pieces-choose">
              <form method="get" className="flex flex-wrap items-end gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="text-body font-semibold text-fg">Pièces de l&apos;établissement</h2>
                  <p className="text-xs text-muted">
                    Choisissez un établissement pour voir sa liste de pièces à déposer.
                  </p>
                </div>
                <Select name="e" aria-label="Établissement" className="h-10 w-auto min-w-48">
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </Select>
                <button className={buttonClass("secondary", "md")}>Afficher</button>
              </form>
            </Card>
          )
        ))}
      <h2 className="mb-3 text-lead font-bold text-fg">Tous les documents</h2>
      <nav
        aria-label="Catégories"
        className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0"
      >
        <Link href={link({ c: null })} className={pill(!cat)}>
          Toutes
        </Link>
        {DOC_CATEGORIES.map((c) => (
          <Link key={c.code} href={link({ c: c.code })} className={pill(cat === c.code)}>
            {c.label}
          </Link>
        ))}
        <Link href={link({ archives: archived ? null : "1" })} className={`${pill(archived)} ml-auto`}>
          {archived && <Check aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" />}Archives
        </Link>
      </nav>
      {list.rows.length === 0 ? (
        <EmptyState
          title={
            archived
              ? "Aucun document archivé"
              : cat
                ? "Aucun document dans cette catégorie"
                : "Aucun document pour l'instant"
          }
          action={
            manage && !archived ? (
              <Link
                href={`/documents/nouveau${cat ? `?c=${cat}` : ""}`}
                className="text-sm text-accent hover:underline"
              >
                Ajouter un document
              </Link>
            ) : undefined
          }
        >
          Commencez par ce qui a une date : assurance, contrôle des extincteurs, électricité et gaz, nettoyage de la
          hotte, licence, bail.
        </EmptyState>
      ) : (
        <Card className="overflow-hidden p-0!">
          <ul className="divide-y divide-border">
            {list.rows.map((d) => (
              <li key={d.id}>
                <Link
                  href={`/documents/${d.id}`}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 transition-colors hover:bg-surface-2/50"
                  data-doc={d.title}
                >
                  <FileText
                    className={`h-5 w-5 shrink-0 ${d.fileName ? "text-accent" : "text-muted"}`}
                    aria-label={d.fileName ? "Fichier joint" : "Sans fichier"}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 block font-medium text-fg">{d.title}</span>
                    <span className="block text-xs text-muted">
                      {docCategoryLabel(d.category)}
                      {d.party ? ` · ${d.party}` : ""}
                      {scope.selection === "all" ? ` · ${d.establishment}` : ""}
                      {d.expiresOn ? ` · échéance le ${fr(d.expiresOn)}` : ""}
                    </span>
                    {(d.sensitivity !== "normal" ||
                      d.duplicateOfId ||
                      (!archived && (d.notice.state === "soon" || d.notice.state === "passed"))) && (
                      <span className="mt-1 flex flex-wrap gap-1">
                        {d.sensitivity !== "normal" && (
                          <Badge tone={d.sensitivity === "restreint" ? "danger" : "neutral"}>
                            {sensitivityLabel(d.sensitivity)}
                          </Badge>
                        )}
                        {d.duplicateOfId && <Badge tone="warning">Doublon</Badge>}
                        {!archived && (d.notice.state === "soon" || d.notice.state === "passed") && (
                          <Badge tone="warning" title={noticeLabel(d.notice.state, d.notice.days)}>
                            Préavis
                          </Badge>
                        )}
                      </span>
                    )}
                    {!archived && (
                      <span className="mt-1 block sm:hidden">
                        <Badge tone={TONE[d.due.state]}>{dueLabel(d.due.state, d.due.days)}</Badge>
                      </span>
                    )}
                  </span>
                  {!archived && (
                    <span className="hidden sm:inline-flex">
                      <Badge tone={TONE[d.due.state]}>{dueLabel(d.due.state, d.due.days)}</Badge>
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
          {!annual.isZero() && (
            <p className="border-t border-border bg-surface-2/70 px-5 py-2.5 text-xs text-muted">
              Coût annuel des documents affichés (renseigné) : {formatEUR(annual)} TTC
            </p>
          )}
        </Card>
      )}
      {manage && (
        <Card className="mt-6">
          <form method="get" action="/documents/export" className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="e" value={scope.selection} />
            <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
              <h2 className="text-body font-semibold text-fg">Exporter le coffre (ZIP)</h2>
              <p className="text-xs text-muted">
                Les documents que vous pouvez consulter{scope.selection === "all" ? ", tous établissements" : ""},
                rangés par établissement et catégorie, avec un index. L&apos;export est enregistré dans le journal.
              </p>
              <div className="mt-2 flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="archives" value="1" /> Inclure les archives
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="versions" value="1" /> Inclure les fichiers remplacés
                </label>
              </div>
            </div>
            <button className={buttonClass("secondary", "md") + " w-full sm:w-auto"}>Exporter (ZIP)</button>
          </form>
        </Card>
      )}
    </>
  );
}
