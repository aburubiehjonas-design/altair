import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import type { Metadata } from "next";
import Link from "next/link";
import { Search } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { FAMILIES, pieceByCode, progressOf } from "@/lib/administratif/catalogue";
import { papersToDeposit } from "@/lib/services/administratif/administratif-ensemble";
import { adminBoard, toHandle } from "@/lib/services/administratif/administratif-board";
import { motsCherches } from "@/lib/format/sans-accent";
import { wordsInDocuments } from "@/lib/services/administratif/administratif-contenu";
import { documentExtras, type DocumentExtra } from "@/lib/services/administratif/administratif-documents";
import { listDocuments } from "@/lib/services/finance/business-docs-lecture";
import { plain } from "@/lib/administratif/read-document";
import { remindersOf } from "@/lib/administratif/echeances";
import { todayParis } from "@/lib/web/scope";
import { Alert, Card, EmptyState, Input, buttonClass } from "@/components/ui/primitives";
import { FilterChips } from "@/components/ui/filter-chips";
import { pluriel } from "@/lib/format/pluriel";
import { loadScope } from "../../scope-data";
import { pickEstablishment } from "../../rh/rh-shell";
import { pageOf } from "@/lib/administratif/pages";
import { Pager } from "@/components/ui/pager";
import { ActivityAsk } from "../activity-ask";
import { AdminShell } from "../admin-shell";
import { DepositForm } from "./deposit-form";
import { familiesToDeposit, searchDocuments } from "./page-donnees";
import { Archives, Group, Listes, PER_PAGE, Resultats } from "./parties";
import type { AdminDoc, PieceView } from "@/lib/services/administratif/administratif-board";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Administratif · Documents" };
/** La page, une fois ses documents lus. */
function DocumentsView({
  p,
  b,
  est,
  scope,
  manage,
  initial,
  due,
  free,
  today,
  q,
  wanted,
  active,
  all,
  href,
  todo,
  toDeposit,
  families,
  sees,
  found,
  foundArchives,
  byContent,
  cut,
  pager,
  back,
  common,
  target,
  archived,
  archives,
  shown,
  s,
}: {
  p: Awaited<ReturnType<typeof progressOf>>;
  b: Awaited<ReturnType<typeof adminBoard>>;
  est: NonNullable<Awaited<ReturnType<typeof pickEstablishment>>>;
  scope: Awaited<ReturnType<typeof loadScope>>;
  manage: boolean;
  initial: string;
  due: AdminDoc | undefined;
  free: PieceView | undefined;
  today: string;
  q: string;
  wanted: string;
  active: string;
  all: PieceView[];
  href: (v: string) => string;
  todo: Awaited<ReturnType<typeof toHandle>>;
  toDeposit: PieceView[];
  families: { code: string; label: string; rows: PieceView[] }[];
  sees: boolean;
  found: Awaited<ReturnType<typeof searchDocuments>>["found"];
  foundArchives: Awaited<ReturnType<typeof searchDocuments>>["foundArchives"];
  byContent: Awaited<ReturnType<typeof searchDocuments>>["byContent"];
  cut: <T>(rows: readonly T[]) => T[];
  pager: ReactNode;
  back: ReactNode;
  common: {
    est: string;
    manage: boolean;
    open: boolean;
    extras: Map<string, DocumentExtra>;
    ouvrir: (h: string) => string | null;
  };
  target: PieceView | undefined;
  archived: Awaited<ReturnType<typeof listDocuments>>["rows"];
  archives: Awaited<ReturnType<typeof listDocuments>>["rows"];
  shown: { code: string; label: string; rows: PieceView[] }[];
  s: Awaited<ReturnType<typeof requirePage>>;
}) {
  return (
    <AdminShell
      path="/administratif/documents"
      title="Documents"
      description={`${p.ready} sur ${p.total} attendus à jour${b.others.length ? `, ${pluriel(b.others.length, "autre", "autres")} en plus` : ""}. Rappel avant chaque échéance.`}
      est={est}
      ests={scope.establishments}
    >
      {manage ? (
        <DepositForm
          key={`${est.id}-${initial}-${due?.id ?? ""}`}
          establishmentId={est.id}
          initial={initial}
          families={familiesToDeposit(b.pieces, free, due, today)}
        />
      ) : (
        <div className="mb-4">
          <Alert tone="info" title="Lecture seule : votre accès ne permet pas de déposer un document." />
        </div>
      )}
      <form role="search" action="/administratif/documents" className="mb-3 flex gap-2" data-doc-search>
        <input type="hidden" name="e" value={est.id} />
        <Input
          key={q}
          type="search"
          name="q"
          defaultValue={q}
          maxLength={80}
          aria-label="Rechercher un document"
          placeholder="Nom, prestataire, ou un mot du document…"
          className="w-full lg:max-w-md"
        />
        <button type="submit" className={buttonClass("secondary") + " shrink-0"}>
          <Search className="h-4 w-4" aria-hidden />
          Chercher
        </button>
      </form>
      <FilterChips
        label="Filtrer les documents"
        active={q || wanted ? "" : active}
        items={[
          { key: "tout", label: "Tout", count: all.length, href: href("tout") },
          { key: "traiter", label: "À traiter", count: todo.length, href: href("traiter") },
          ...(toDeposit.length || active === "deposer"
            ? [{ key: "deposer", label: "À déposer", count: toDeposit.length, href: href("deposer") }]
            : []),
          ...families.map((f) => ({ key: f.code, label: f.label, href: href(f.code) })),
          ...(sees ? [{ key: "archives", label: "Archives", href: href("archives") }] : []),
        ]}
      />
      {q ? (
        <Resultats
          q={q}
          found={found}
          foundArchives={foundArchives}
          byContent={byContent}
          cut={cut}
          pager={pager}
          back={back}
          common={common}
        />
      ) : target ? (
        <div data-doc-target>
          <Group title={target.label} rows={[target]} {...common} open />
          {back}
        </div>
      ) : wanted ? (
        <div data-doc-target>
          {archived.length ? (
            <Archives rows={archived} est={est.id} manage={manage} />
          ) : (
            <Card>
              <p className="text-sm text-muted">
                Ce document n&apos;existe plus, ou votre accès ne permet pas de le voir.
              </p>
            </Card>
          )}
          {back}
        </div>
      ) : active === "archives" ? (
        <>
          <Archives rows={cut(archives)} count={archives.length} est={est.id} manage={manage} />
          {pager}
        </>
      ) : (active === "traiter" && !todo.length) || (active === "deposer" && !toDeposit.length) ? (
        <Card>
          <p className="text-sm text-muted">{active === "deposer" ? "Aucun papier à déposer." : "Tout est à jour."}</p>
        </Card>
      ) : (
        <Listes
          active={active}
          families={active === "tout" ? families : shown}
          todo={todo}
          toDeposit={toDeposit}
          cut={cut}
          href={href}
          pager={pager}
          ask={<ActivityAsk activity={b.activity} est={est.id} editable={hasPermission(s.ctx, "compliance.manage")} />}
          common={common}
        />
      )}
    </AdminShell>
  );
}

/** Administratif › Documents (v0.797) : les 42 pièces par famille, leur état, le dépôt et les échéances. */
export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const manage = hasPermission(s.ctx, "documents.manage"),
    sees = hasPermission(s.ctx, "documents.view");
  const [b, extras] = await Promise.all([
    adminBoard(s.ctx, est.id),
    sees ? documentExtras(s.ctx, est.id) : new Map<string, DocumentExtra>(),
  ]);
  const all = [...b.pieces, ...b.others];
  const p = progressOf(b.pieces.map((x) => x.state));
  const todo = toHandle(all);
  // Même liste que « Papiers à déposer » de l'accueil : le nombre annoncé est celui qui s'affiche ici.
  const toDeposit = sees ? await papersToDeposit(s.ctx, all) : [];
  const families = [
    ...FAMILIES.map((f) => ({ ...f, rows: b.pieces.filter((x) => x.family === f.code) })),
    { code: "autres", label: "Autres documents", rows: b.others },
  ].filter((f) => f.rows.length);
  const q = String(sp.q ?? "")
    .trim()
    .slice(0, 80);
  // Même règle que la recherche d'ALTAIR : « contrats » trouve « Contrat Sacem ».
  const words = motsCherches(plain(q));
  // Lien direct vers un document (recherche générale, notification) : sa pièce s'affiche seule, ouverte.
  const wanted = String(sp.doc ?? "");
  const target = wanted ? all.find((x) => x.docs.some((d) => d.id === wanted)) : undefined;
  // « Renouveler » : le dépôt vise déjà le papier échu ou bientôt échu, sans avoir à le rechercher dans la liste.
  const today = todayParis();
  const due = target?.docs.find((d) => d.id === wanted && remindersOf(d, today).length > 0);
  const free = b.others.find((x) => x.code === sp.piece) ?? (due && !pieceByCode(target!.code) ? target : undefined);
  const initial = String(sp.piece ?? (due ? target!.code : ""));
  const archives =
    sees && (sp.voir === "archives" || (wanted && !target) || q)
      ? (await listDocuments(s.ctx, { selection: est.id, archived: true }, todayParis())).rows
      : [];
  const archived = wanted && !target ? archives.filter((d) => d.id === wanted) : [];
  const inside = words.length ? await wordsInDocuments(s.ctx, est.id, words) : new Map<string, Set<string>>();
  const { found, foundArchives, byContent } = searchDocuments({ all, archives, words, inside, extras });
  const view = String(sp.voir ?? "tout");
  const shown = families.filter((f) => view === "tout" || f.code === view);
  const active =
    view === "traiter" || (sees && view === "deposer") || (sees && view === "archives") || shown.length ? view : "tout";
  const href = (v: string) => `/administratif/documents?e=${est.id}${v === "tout" ? "" : `&voir=${v}`}`;
  const common = { est: est.id, manage, open: false, extras, ouvrir: (h: string) => lienOuvrable(s.ctx, h) };
  // Une seule liste longue à l'écran à la fois : résultats, archives, à traiter ou une famille.
  const long = q
    ? found
    : active === "archives"
      ? archives
      : active === "traiter"
        ? todo
        : active === "deposer"
          ? toDeposit
          : (shown[0]?.rows ?? []);
  const { page, pages } = pageOf<unknown>(long, sp.page, PER_PAGE);
  const cut = <T,>(rows: readonly T[]) => pageOf(rows, sp.page, PER_PAGE).rows;
  const pager = (
    <Pager
      page={page}
      pages={pages}
      label="Pages de documents"
      className="mt-4"
      href={(n) =>
        `${q ? `/administratif/documents?e=${est.id}&q=${encodeURIComponent(q)}` : href(active)}${n > 1 ? `&page=${n}` : ""}`
      }
    />
  );
  const back = (
    <Link
      href={href("tout")}
      className="inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline"
    >
      Voir tous les documents
    </Link>
  );
  return (
    <DocumentsView
      p={p}
      b={b}
      est={est}
      scope={scope}
      manage={manage}
      initial={initial}
      due={due}
      free={free}
      today={today}
      q={q}
      wanted={wanted}
      active={active}
      all={all}
      href={href}
      todo={todo}
      toDeposit={toDeposit}
      families={families}
      sees={sees}
      found={found}
      foundArchives={foundArchives}
      byContent={byContent}
      cut={cut}
      pager={pager}
      back={back}
      common={common}
      target={target}
      archived={archived}
      archives={archives}
      shown={shown}
      s={s}
    />
  );
}
