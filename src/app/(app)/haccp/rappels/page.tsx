import { AllCodes } from "./all-codes";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { recallWhy } from "@/lib/haccp/recalls";
import { recallOverview, strengthOfTitle, type RecallRow } from "@/lib/services/haccp/product-recalls";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, PageHeader } from "@/components/ui/primitives";
import { Pager } from "@/components/ui/pager";
import { loadScope } from "../../scope-data";
import { closeCorrectiveActionAction, decideCorrectiveActionAction } from "../auto-actions";
import { checkRecallsNowAction } from "../hygiene-actions";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { pageDemandee } from "@/lib/format/pagination";
import { pluriel } from "@/lib/format/pluriel";
import { fmtDateTime } from "@/lib/format/date-heure";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Rappels de produits" };

/** Rappels récents : 5 par page, les plus récents d'abord (v0.506, demande du porteur du 16/12/2026). */
const RECALLS_PER_PAGE = 5;
/** C01-070 : rappels qui vous concernent, à traiter puis traités, dix par page (la page pesait 2,4 Mo avec un an de rappels). */
const MINE_PER_PAGE = 10;

const day = (d: Date) =>
  dateFr({
    timeZone: "Europe/Paris",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(d));

/** Réponses toutes prêtes, un toucher sur la tablette (v0.385). */
const QUICK_ANSWERS = [
  { label: "Pas chez nous", text: "Stock vérifié : produit ou lot non présent, rien à faire" },
  { label: "Trouvé : rendu au fournisseur", text: "Lot présent : isolé, non servi, retourné au fournisseur" },
  { label: "Trouvé : jeté", text: "Lot présent : détruit, perte déclarée dans le stock" },
  { label: "Déjà consommé", text: "Produit déjà consommé avant le rappel : rien à retirer" },
] as const;

function RecallCard({ r, canRecord, canManage }: { r: RecallRow; canRecord: boolean; canManage: boolean }) {
  const open = !!r.action && !r.action.closedAt;
  const strength = r.action ? strengthOfTitle(r.action.title) : null;
  const waiting = open && !!r.action?.proposedAt;
  return (
    <Card
      className={open ? (strength === "a_verifier" ? "border-2 border-warning" : "border-2 border-danger") : undefined}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-fg">{r.label}</p>
          <p className="text-xs text-muted">
            {[
              r.brand,
              r.subcategory,
              `publié le ${day(r.publishedAt)}`,
              r.ficheNumber ? `fiche ${r.ficheNumber}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {r.action ? (
          r.action.closedAt ? (
            <Badge tone="success">Traité</Badge>
          ) : waiting ? (
            <Badge tone="warning">À valider</Badge>
          ) : (
            <Badge tone={strength === "a_verifier" ? "warning" : "danger"}>
              {strength === "a_verifier"
                ? "À vérifier"
                : strength === "probable"
                  ? "Probablement concerné"
                  : "Concerné"}
            </Badge>
          )
        ) : null}
      </div>
      {r.action?.detail && <p className="mt-2 text-sm text-fg">{recallWhy(r.action.detail)}</p>}
      <dl className="mt-2 grid gap-1 text-sm text-muted">
        {r.reason && (
          <div>
            <dt className="inline font-medium text-fg">Motif&nbsp;: </dt>
            <dd className="inline">{r.reason}</dd>
          </div>
        )}
        {r.risks && (
          <div>
            <dt className="inline font-medium text-fg">Risque&nbsp;: </dt>
            <dd className="inline">{r.risks}</dd>
          </div>
        )}
        {r.references && (
          <div>
            <dt className="inline font-medium text-fg">Références&nbsp;: </dt>
            <dd className="inline">{r.references.replace(/¤/g, " · ")}</dd>
          </div>
        )}
        {r.lots.length > 0 && (
          <div>
            <dt className="inline font-medium text-fg">Lots&nbsp;: </dt>
            <dd className="inline">
              <AllCodes codes={r.lots} max={12} />
            </dd>
          </div>
        )}
        {r.gtins.length > 0 && (
          <div>
            <dt className="inline font-medium text-fg">Codes-barres&nbsp;: </dt>
            <dd className="inline">
              <AllCodes codes={r.gtins.map((g) => g.replace(/^0+(?=\d{13})/, ""))} max={6} />
            </dd>
          </div>
        )}
        {r.distributors && (
          <div>
            <dt className="inline font-medium text-fg">Distributeurs&nbsp;: </dt>
            <dd className="inline">{r.distributors}</dd>
          </div>
        )}
      </dl>
      {r.ficheUrl && (
        <a
          href={r.ficheUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline"
        >
          Fiche officielle RappelConso
        </a>
      )}
      {r.action &&
        (r.action.closedAt ? (
          <p className="mt-3 rounded-xl border border-border bg-surface-2/60 p-3 text-sm text-fg">
            <span className="font-medium">Action menée&nbsp;:</span> {r.action.actionTaken}
            <span className="mt-1 block text-xs text-muted">{fmtDateTime(new Date(r.action.closedAt))}</span>
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {/* C01-135 : la réponse de l'équipe ne se voyait nulle part ici, chacun la redonnait. */}
            {waiting && (
              <div className="rounded-xl border border-border bg-surface-2/60 p-3 text-sm text-fg" data-recall-waiting>
                <p>
                  <span className="font-medium">Réponse de l&apos;équipe&nbsp;:</span> {r.action.proposedAction}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {fmtDateTime(new Date(r.action.proposedAt!))} · en attente du responsable
                </p>
                {canManage && (
                  <ActionForm
                    action={decideCorrectiveActionAction}
                    hidden={{ id: r.action.id, decision: "valider", lue: new Date(r.action.proposedAt!).toISOString() }}
                    submit="Valider cette réponse"
                    className="mt-2"
                  />
                )}
              </div>
            )}
            {!waiting && r.action.refusalNote && (
              <p className="rounded-xl border border-danger/40 bg-danger/5 p-3 text-sm text-danger">
                Refusé&nbsp;: {r.action.refusalNote}
              </p>
            )}
            {canRecord && (!waiting || canManage) && (
              <>
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                  {QUICK_ANSWERS.map((a) => (
                    <ActionForm
                      key={a.label}
                      action={closeCorrectiveActionAction}
                      hidden={{ id: r.action!.id, actionTaken: a.text }}
                      submit={a.label}
                      pending="…"
                      className="space-y-1"
                      buttonClass="flex min-h-12 w-full items-center rounded-btn border border-border bg-surface px-3 py-2 text-left text-sm font-medium text-fg shadow-xs touch-manipulation hover:border-border-strong hover:bg-surface-2 disabled:opacity-50"
                    />
                  ))}
                </div>
                <details>
                  <summary className="cursor-pointer text-sm text-muted">Autre</summary>
                  <ActionForm
                    action={closeCorrectiveActionAction}
                    hidden={{ id: r.action.id }}
                    submit="Valider"
                    className="mt-2"
                  >
                    <Input
                      id={`rc-${r.action.id}`}
                      name="actionTaken"
                      aria-label="Ce qui a été fait"
                      required
                      maxLength={1000}
                      placeholder="Ce qui a été fait"
                    />
                  </ActionForm>
                </details>
              </>
            )}
          </div>
        ))}
    </Card>
  );
}

/** Rappels qui touchent vos produits. */
function RappelsPourVous({
  neverRead,
  open,
  data,
  todo,
  canRecord,
  canManage,
  listHref,
  closed,
  sp,
  done,
  pageRows,
  page,
  pages,
  pageHref,
}: {
  neverRead: boolean;
  open: Awaited<ReturnType<typeof recallOverview>>["mine"];
  data: NonNullable<Awaited<ReturnType<typeof recallOverview>> | null>;
  todo: Awaited<ReturnType<typeof pageDemandee>>;
  canRecord: boolean;
  canManage: boolean;
  listHref: (key: "page" | "pt" | "pc", anchor: string) => (n: number) => string;
  closed: Awaited<ReturnType<typeof recallOverview>>["mine"];
  sp: Record<string, string | string[] | undefined>;
  done: Awaited<ReturnType<typeof pageDemandee>>;
  pageRows: RecallRow[];
  page: number;
  pages: number;
  pageHref: (n: number) => string;
}) {
  return (
    <div className="space-y-4">
      <h2 id="rappels-pour-vous" className="scroll-mt-20 text-lead font-semibold text-fg">
        Pour vous{neverRead ? "" : ` (${open.length} à traiter)`}
      </h2>
      {!data.mine.length ? (
        <EmptyState title={neverRead ? "Pas encore vérifié" : "Aucun rappel pour vous"}>
          {data.state?.lastSuccessAt
            ? `Dernière vérification le ${fmtDateTime(new Date(data.state.lastSuccessAt))}.`
            : "Vos achats seront comparés aux rappels officiels dès la première lecture de RappelConso."}
        </EmptyState>
      ) : (
        <>
          {/* C01-240 : la même consigne était recopiée sur chaque rappel ; une fois, au-dessus de la liste. */}
          {open.length > 0 && (
            <ol
              className="grid list-decimal gap-x-6 gap-y-1 rounded-xl bg-danger/7 py-3 pl-8 pr-3 text-sm font-medium text-fg sm:grid-cols-3"
              aria-label="À faire pour chaque rappel"
              data-recall-steps
            >
              <li>Chercher le produit et le lot.</li>
              <li>Trouvé&nbsp;: à part, ne pas servir.</li>
              <li>Toucher ce que vous avez fait.</li>
            </ol>
          )}
          <ul className="space-y-4">
            {open.slice(todo.debut, todo.debut + MINE_PER_PAGE).map((r) => (
              <li key={r.action?.id ?? r.id}>
                <RecallCard r={r} canRecord={canRecord} canManage={canManage} />
              </li>
            ))}
          </ul>
          <Pager
            page={todo.page}
            pages={todo.pages}
            href={listHref("pt", "rappels-pour-vous")}
            label="Pages des rappels à traiter"
          />
          {closed.length > 0 && (
            <details id="rappels-traites" className="scroll-mt-20 space-y-4" data-recalls-closed open={!!sp.pc}>
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-accent">
                Voir {pluriel(closed.length, "rappel traité", "rappels traités")}
              </summary>
              {closed.slice(done.debut, done.debut + MINE_PER_PAGE).map((r) => (
                <RecallCard key={r.action?.id ?? r.id} r={r} canRecord={canRecord} canManage={canManage} />
              ))}
              <Pager
                page={done.page}
                pages={done.pages}
                href={listHref("pc", "rappels-traites")}
                label="Pages des rappels traités"
              />
            </details>
          )}
        </>
      )}
      <h2 id="rappels-recents" className="scroll-mt-20 pt-2 text-body font-semibold text-fg">
        {data.search ? `Résultats pour « ${data.search} »` : "Rappels alimentaires des 30 derniers jours"}
        {neverRead ? "" : ` (${data.recent.length})`}
      </h2>
      {!data.recent.length ? (
        <EmptyState title={data.search ? "Aucun rappel trouvé" : "Aucun rappel lu"}>
          {data.search
            ? "Aucune fiche lue par ALTAIR depuis un an ne correspond à cette recherche."
            : data.state?.lastError
              ? "RappelConso n'a pas encore répondu : ALTAIR réessaie tout seul toutes les 3 heures."
              : "La première lecture a lieu au premier passage du matin."}
        </EmptyState>
      ) : (
        <>
          {pageRows.map((r) => (
            <RecallCard key={r.id} r={r} canRecord={false} canManage={false} />
          ))}
          <Pager page={page} pages={pages} href={pageHref} label="Pages des rappels alimentaires" />
        </>
      )}
    </div>
  );
}

export default async function RecallsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const q = typeof sp.q === "string" ? sp.q : "";
  const canRecord = hasPermission(s.ctx, "haccp.record");
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const data = est ? await recallOverview(s.ctx, est.id, { search: q }) : null;
  const open = data?.mine.filter((r) => !r.action?.closedAt) ?? [];
  const closed = data?.mine.filter((r) => r.action?.closedAt) ?? [];
  const recentCount = data?.recent.length ?? 0;
  // C01-051 : tant que RappelConso n'a jamais répondu, un « 0 » laisserait croire qu'il n'y a aucun rappel.
  const neverRead = !data?.state?.lastSuccessAt && !recentCount && !data?.mine.length;
  const pages = Math.max(1, Math.ceil(recentCount / RECALLS_PER_PAGE));
  const askedPage = Number.parseInt(typeof sp.page === "string" ? sp.page : "1", 10);
  const page = Number.isFinite(askedPage) ? Math.min(Math.max(askedPage, 1), pages) : 1;
  const pageRows = data?.recent.slice((page - 1) * RECALLS_PER_PAGE, page * RECALLS_PER_PAGE) ?? [];
  const todo = pageDemandee(sp.pt, open.length, MINE_PER_PAGE);
  const done = pageDemandee(sp.pc, closed.length, MINE_PER_PAGE);
  /** Change une seule des trois listes et garde la page des deux autres. */
  const listHref = (key: "page" | "pt" | "pc", anchor: string) => (n: number) => {
    const u = new URLSearchParams();
    if (est) u.set("e", est.id);
    if (q) u.set("q", q);
    for (const [k, v] of Object.entries({ page, pt: todo.page, pc: done.page, [key]: n }))
      if (v > 1 || (k === "pc" && k === key)) u.set(k, String(v));
    return `/haccp/rappels?${u.toString()}#${anchor}`;
  };
  const pageHref = listHref("page", "rappels-recents");
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Rappels de produits"
        description="Rappels officiels (RappelConso) comparés chaque matin à vos achats."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canRecord && (
              <Link
                href={`/haccp/alerte${est ? `?e=${est.id}` : ""}`}
                className="inline-flex h-11 items-center rounded-btn border border-danger/40 px-4 text-sm font-semibold text-danger hover:bg-danger/8"
              >
                Alerte sanitaire
              </Link>
            )}
            <EstablishmentPicker
              action="/haccp/rappels"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
          </div>
        }
      />
      {!est || !data ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
          <RappelsPourVous
            neverRead={neverRead}
            open={open}
            data={data}
            todo={todo}
            canRecord={canRecord}
            canManage={canManage}
            listHref={listHref}
            closed={closed}
            sp={sp}
            done={done}
            pageRows={pageRows}
            page={page}
            pages={pages}
            pageHref={pageHref}
          />
          <div className="space-y-4 xl:self-start">
            <Card>
              <CardTitle>Veille</CardTitle>
              <ul className="space-y-1 text-sm text-fg">
                <li>
                  Dernière lecture réussie&nbsp;:{" "}
                  <span className="font-medium">
                    {data.state?.lastSuccessAt ? fmtDateTime(new Date(data.state.lastSuccessAt)) : "Donnée manquante"}
                  </span>
                </li>
                {/* C-14 (audit 21/12) : jamais le message technique brut (« fetch failed ») ; il reste dans l'infobulle pour l'assistance. */}
                {data.state?.lastError && (
                  <li className="text-danger" title={data.state.lastError}>
                    Le site RappelConso n&apos;a pas répondu
                    {data.state.lastAttemptAt ? ` le ${fmtDateTime(new Date(data.state.lastAttemptAt))}` : ""} : nouvel
                    essai tout seul dans les 3&nbsp;heures.
                  </li>
                )}
                <li>
                  Rappels alimentaires publiés sur 30&nbsp;jours&nbsp;:{" "}
                  <span className="font-medium">{neverRead ? "Donnée manquante" : data.last30}</span>
                </li>
              </ul>
              {canRecord && (
                <ActionForm
                  action={checkRecallsNowAction}
                  hidden={{ establishmentId: est.id }}
                  submit="Vérifier maintenant"
                  pending="Vérification…"
                  className="mt-3"
                />
              )}
              <p className="mt-3 text-xs leading-relaxed text-muted">
                Source&nbsp;: RappelConso (data.economie.gouv.fr).
              </p>
            </Card>
            <Card>
              <CardTitle>Chercher un produit</CardTitle>
              <form action="/haccp/rappels" className="flex gap-2">
                <input type="hidden" name="e" value={est.id} />
                <Input
                  name="q"
                  defaultValue={q}
                  placeholder="Nom, lot, code…"
                  maxLength={80}
                  aria-label="Produit, marque, n° de lot ou code-barres"
                />
                <button
                  type="submit"
                  className="h-10 shrink-0 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                >
                  Chercher
                </button>
              </form>
              {q && (
                <Link
                  href={`/haccp/rappels?e=${est.id}`}
                  className="mt-2 inline-block text-xs text-muted hover:text-fg"
                >
                  Effacer la recherche
                </Link>
              )}
              <p className="mt-2 text-xs text-muted">
                Recherche dans les rappels des 12&nbsp;derniers mois lus par ALTAIR.
              </p>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
