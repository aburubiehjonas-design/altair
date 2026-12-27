import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronDown, ExternalLink, Search } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { FAMILIES, pieceByCode, progressOf } from "@/lib/administratif/catalogue";
import { papersToDeposit } from "@/lib/services/administratif/administratif-ensemble";
import { adminBoard, toHandle, type AdminDoc, type PieceView } from "@/lib/services/administratif/administratif-board";
import { motsCherches } from "@/lib/format/sans-accent";
import { wordsInDocuments } from "@/lib/services/administratif/administratif-contenu";
import { documentExtras, type DocumentExtra } from "@/lib/services/administratif/administratif-documents";
import { listDocuments } from "@/lib/services/finance/business-docs";
import { plain } from "@/lib/administratif/read-document";
import { cents } from "@/lib/administratif/objectives";
import { remindersOf } from "@/lib/administratif/echeances";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, EmptyState, Input, buttonClass } from "@/components/ui/primitives";
import { FilterChips } from "@/components/ui/filter-chips";
import { PhoneFold } from "@/components/ui/phone-fold";
import { pluriel } from "@/lib/format/pluriel";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { pickEstablishment } from "../../rh/rh-shell";
import { pageOf } from "@/lib/administratif/pages";
import { Pager } from "@/components/ui/pager";
import { ActivityAsk } from "../activity-ask";
import { AdminShell, StateBadge, linkButton } from "../admin-shell";
import { archiveDocumentAction, restoreDocumentAction } from "./actions";
import { DepositForm } from "./deposit-form";
import { EditDocument } from "./edit-document";
import { summaryLink } from "./summary-link";

export const metadata: Metadata = { title: "Administratif · Documents" };
const TODO_MAX = 6;
/** Au-delà, la suite est à la page suivante : 400 documents d'un coup pesaient 3 Mo et 28 écrans de téléphone. */
const PER_PAGE = 30;
/** Aperçu d'une famille sur la page « Tout ». Les 42 pièces du catalogue tiennent dessous : seuls les ajouts libres débordent. */
const FAMILY_MAX = 15;
const fr = (iso: string) => iso.split("-").reverse().join("/");

type Extras = Map<string, DocumentExtra>;
const file = (id: string, version?: string) =>
  `/administratif/documents/fichier/${id}${version ? `?v=${version}` : ""}`;

function DocRow({
  d,
  extra,
  est,
  manage,
  date,
}: {
  d: AdminDoc;
  extra?: DocumentExtra;
  est: string;
  manage: boolean;
  /** « Dater » mène ici : la fiche s'ouvre sur ses dates. */
  date?: boolean;
}) {
  const about = [
    d.party,
    d.reference && `réf. ${d.reference}`,
    extra?.annualCost && `${cents(extra.annualCost)} par an`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li className="py-3" data-doc={d.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-sm">
          <span className="block break-words font-medium">{d.title}</span>
          {d.fileName && <span className="block break-all text-xs text-muted">{d.fileName}</span>}
          <span className="block text-xs text-muted">
            {d.issuedOn ? `Daté du ${fr(d.issuedOn)}` : `Déposé le ${fr(d.createdOn)}`}
            {d.expiresOn ? ` · échéance ${fr(d.expiresOn)}` : ""}
            {d.noticeOn ? ` · préavis avant le ${fr(d.noticeOn)}` : ""}
          </span>
          {about && <span className="block break-words text-xs text-muted">{about}</span>}
          {extra?.notes && (
            <span className="mt-1 block whitespace-pre-line break-words text-xs text-muted">{extra.notes}</span>
          )}
        </p>
        {d.fileName && (
          <a
            href={file(d.id)}
            target="_blank"
            rel="noopener"
            aria-label={`Ouvrir : ${d.title}`}
            className={buttonClass("secondary", "sm")}
          >
            Ouvrir
          </a>
        )}
      </div>
      {!!extra?.versions.length && (
        <details className="mt-1">
          <summary className={summaryLink}>
            {pluriel(extra.versions.length, "ancienne version", "anciennes versions")}
          </summary>
          <ul className="space-y-1 pb-2">
            {extra.versions.map((v) => (
              <li key={v.id} className="text-xs text-muted">
                <a
                  href={file(d.id, v.id)}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex min-h-11 items-center break-all font-medium text-accent hover:underline lg:min-h-6"
                >
                  {v.fileName}
                </a>{" "}
                · remplacée le {fr(v.replacedOn)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {manage && (
        <div className="mt-1 flex flex-wrap items-start gap-x-3">
          <EditDocument
            est={est}
            start={date}
            d={{
              id: d.id,
              title: d.title,
              party: d.party,
              reference: d.reference,
              issuedOn: d.issuedOn,
              expiresOn: d.expiresOn,
              noticeOn: d.noticeOn,
              reminderDays: d.reminderDays,
              annualCost: extra?.annualCost ?? null,
              notes: extra?.notes ?? null,
            }}
          />
          <ActionForm
            action={archiveDocumentAction}
            hidden={{ id: d.id, e: est }}
            submit="Archiver"
            quoi={d.title}
            pending="…"
            confirm={`Archiver « ${d.title} » ? Il ne sera plus dans les dossiers de contrôle. Il reste dans Archives, d'où vous pouvez le remettre.`}
            buttonClass="inline-flex min-h-11 items-center px-2 text-xs font-semibold text-muted hover:text-danger lg:min-h-8"
          />
        </div>
      )}
    </li>
  );
}

type Archived = Awaited<ReturnType<typeof listDocuments>>["rows"][number];
/** Documents archivés : consultables, et remis en place d'un toucher (sauf s'ils ont été renouvelés). */
function Archives({
  rows,
  count = rows.length,
  est,
  manage,
}: {
  rows: Archived[];
  /** Nombre total quand seule une partie est montrée. */
  count?: number;
  est: string;
  manage: boolean;
}) {
  if (!rows.length)
    return (
      <Card>
        <p className="text-sm text-muted">Aucun document archivé ici.</p>
      </Card>
    );
  return (
    <Card data-archives>
      <CardTitle>Archives ({count})</CardTitle>
      <ul className="divide-y divide-border">
        {rows.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-3" data-doc={d.id}>
            <p className="min-w-0 flex-1 basis-56 text-sm">
              <span className="block break-words font-medium">{d.title}</span>
              {d.fileName && <span className="block break-all text-xs text-muted">{d.fileName}</span>}
              <span className="block text-xs text-muted">
                Archivé le {fr(todayParis(d.archivedAt!))}
                {d.expiresOn ? ` · échéance ${fr(d.expiresOn)}` : ""}
                {d.replacedById ? " · remplacé par une version plus récente" : ""}
              </span>
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {d.fileName && (
                <a
                  href={file(d.id)}
                  target="_blank"
                  rel="noopener"
                  aria-label={`Ouvrir : ${d.title}`}
                  className={buttonClass("secondary", "sm")}
                >
                  Ouvrir
                </a>
              )}
              {manage && !d.replacedById && (
                <ActionForm
                  action={restoreDocumentAction}
                  hidden={{ id: d.id, e: est }}
                  submit="Remettre en place"
                  quoi={d.title}
                  pending="…"
                  buttonClass={buttonClass("secondary", "sm")}
                />
              )}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Adresse d'une pièce tenue ailleurs, ou null si ce compte n'ouvre pas la page. */
type Ouvrir = (href: string) => string | null;

function Piece({
  p,
  est,
  manage,
  open,
  extras,
  ouvrir,
}: {
  p: PieceView;
  est: string;
  manage: boolean;
  open: boolean;
  extras: Extras;
  ouvrir: Ouvrir;
}) {
  const held = p.source !== "document";
  const tenu = held ? ouvrir(p.href) : null;
  const def = pieceByCode(p.code);
  const toStart = !held && !p.docs.length && p.href.startsWith("/administratif/securite");
  const ouvrirLa =
    p.source === "affichage"
      ? "Préparer les affiches"
      : p.source === "registre"
        ? "Ouvrir le registre"
        : `Ouvrir dans ${p.source === "haccp" ? "HACCP" : "RH"}`;
  const deposer = toStart
    ? "Commencer le registre"
    : !p.docs.length
      ? "Déposer"
      : def?.many
        ? "Ajouter un fichier"
        : "Remplacer";
  return (
    <li data-piece={p.code} data-state={p.state} data-source={p.source}>
      <details className="group" open={open}>
        <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-2 hover:bg-surface-2">
          <span className="min-w-0 flex-1 text-sm">
            <span className="block font-semibold">{p.label}</span>
            <span className="block text-xs text-muted">
              {p.detail}
              {held && ` · ${p.sourceLabel}`}
            </span>
          </span>
          <StateBadge state={p.state} label={p.badge} />
          <ChevronDown className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="border-t border-border bg-surface-2/40 px-4 py-3">
          <p className="text-xs text-muted">
            {p.source === "registre"
              ? "Tenu dans ALTAIR. Un ancien registre en PDF se dépose aussi : le contrôleur reçoit les deux."
              : held
                ? `Tenu dans : ${p.sourceLabel}. Rien à déposer ici, l'état se met à jour tout seul.`
                : p.hint}
          </p>
          {p.docs.length > 0 && (
            <ul className="divide-y divide-border">
              {p.docs.map((d) => (
                <DocRow
                  key={d.id}
                  d={d}
                  extra={extras.get(d.id)}
                  est={est}
                  manage={manage}
                  date={open && p.undated === d.id}
                />
              ))}
            </ul>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            {tenu ? (
              <Link href={tenu} aria-label={`${ouvrirLa} : ${p.label}`} className={linkButton()}>
                <ExternalLink className="h-4 w-4" aria-hidden />
                {ouvrirLa}
              </Link>
            ) : (
              !held &&
              manage &&
              p.state !== "reserve" && (
                <Link
                  href={def && !p.undated ? p.href : `/administratif/documents?e=${est}&piece=${p.code}#deposer`}
                  aria-label={`${deposer} : ${p.label}`}
                  className={linkButton()}
                >
                  {deposer}
                </Link>
              )
            )}
            {(p.source === "registre" || (toStart && p.state !== "reserve")) && manage && (
              <Link
                href={`/administratif/documents?e=${est}&piece=${p.code}#deposer`}
                className={linkButton("secondary")}
              >
                Déposer l'ancien registre
              </Link>
            )}
          </div>
        </div>
      </details>
    </li>
  );
}

function Group({
  id,
  title,
  rows,
  amber,
  count,
  more,
  moreLabel,
  ...rest
}: {
  id?: string;
  title: string;
  rows: PieceView[];
  amber?: boolean;
  count?: number;
  /** Lien vers la liste entière quand seules les premières lignes sont montrées. */
  more?: string;
  moreLabel?: string;
  est: string;
  manage: boolean;
  open: boolean;
  extras: Extras;
  ouvrir: Ouvrir;
}) {
  return (
    <section
      id={id}
      className={cn(
        "break-inside-avoid overflow-hidden rounded-[var(--radius-card)] border bg-surface",
        amber ? "mb-4 border-warning/50" : "border-border",
      )}
    >
      <h2
        className={cn(
          "flex items-center justify-between border-b px-4 py-3 text-base font-semibold",
          amber ? "border-warning/40 bg-warning/12" : "border-border bg-surface-2/60",
        )}
      >
        {title}
        <span className="num text-sm text-muted">{count ?? rows.length}</span>
      </h2>
      <ul className="divide-y divide-border">
        {rows.map((p) => (
          <Piece key={p.code} p={p} {...rest} />
        ))}
      </ul>
      {more && (
        <Link
          href={more}
          className="flex min-h-11 items-center border-t border-border px-4 text-sm font-semibold text-accent hover:underline"
        >
          {moreLabel ?? `Voir les ${count} à traiter`}
        </Link>
      )}
    </section>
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
  const matches = (...texts: (string | null | undefined)[]) => {
    const t = plain(texts.filter(Boolean).join(" "));
    return words.every((w) => t.includes(w));
  };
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
  type Named = { id: string; title: string; fileName: string | null; party: string | null; reference: string | null };
  const named = (d: Named) => [d.title, d.fileName, d.party, d.reference, extras.get(d.id)?.notes];
  /** « Assurance Dupont » : un mot peut être dans la fiche, l'autre dans le fichier. */
  const reads = (d: Named, ...more: string[]) => {
    const has = inside.get(d.id),
      t = plain([...named(d), ...more].filter(Boolean).join(" "));
    return !!has && words.every((w) => has.has(w) || t.includes(w));
  };
  const pieceNamed = (x: PieceView) => matches(x.label, x.hint, ...x.docs.flatMap(named));
  const found = all.filter((x) => pieceNamed(x) || x.docs.some((d) => reads(d, x.label, x.hint)));
  const foundArchives = archives.filter((d) => matches(...named(d)) || reads(d));
  // Pourquoi un document sort alors que son nom ne dit rien du mot cherché.
  const byContent = [
    ...found.flatMap((x) => (pieceNamed(x) ? [] : x.docs.filter((d) => reads(d, x.label, x.hint)))),
    ...foundArchives.filter((d) => !matches(...named(d))),
  ];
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
          families={[
            ...(free
              ? [
                  {
                    label: "À renouveler",
                    pieces: [
                      {
                        code: free.code,
                        label: free.label,
                        many: false,
                        docs: free.docs.filter((d) => d.fileName).map((d) => ({ id: d.id, label: d.title })),
                      },
                    ],
                  },
                ]
              : []),
            ...FAMILIES.map((f) => ({
              label: f.label,
              pieces: b.pieces
                .filter((x) => x.family === f.code && (x.source === "document" || x.source === "registre"))
                .map((x) => ({
                  code: x.code,
                  label: x.label,
                  many: !!pieceByCode(x.code)?.many,
                  notedOn: x.notedOn,
                  ages: !!pieceByCode(x.code)?.maxAgeDays,
                  replace: x.docs.some((d) => d.id === due?.id) ? due?.id : undefined,
                  docs: x.docs.map((d) => ({
                    id: d.id,
                    until: d.fileName && d.expiresOn && d.expiresOn >= today ? d.expiresOn : undefined,
                    label: `${d.fileName ?? d.title}, ${d.expiresOn ? `échéance ${fr(d.expiresOn)}` : d.issuedOn ? `du ${fr(d.issuedOn)}` : `déposé le ${fr(d.createdOn)}`}`,
                  })),
                })),
            })).filter((f) => f.pieces.length),
          ]}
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
        <div className="space-y-4" data-doc-results>
          {byContent.length > 0 && (
            <p className="text-sm text-muted" data-doc-content>
              Mot trouvé dans le texte du fichier :{" "}
              {byContent
                .slice(0, 5)
                .map((d) => d.title)
                .join(", ")}
              {byContent.length > 5 ? ` et ${pluriel(byContent.length - 5, "autre", "autres")}` : ""}.
            </p>
          )}
          {found.length > 0 && (
            <Group title={`Résultats pour « ${q} »`} rows={cut(found)} count={found.length} {...common} />
          )}
          {pager}
          {foundArchives.length > 0 && (
            <Archives
              rows={foundArchives.slice(0, PER_PAGE)}
              count={foundArchives.length}
              est={est.id}
              manage={manage}
            />
          )}
          {foundArchives.length > PER_PAGE && (
            <p className="text-sm text-muted">
              Les {PER_PAGE} premières archives sont affichées : ajoutez un mot pour préciser.
            </p>
          )}
          {!found.length && !foundArchives.length && (
            <Card>
              <p className="text-sm text-muted">Aucun document pour « {q} ».</p>
            </Card>
          )}
          {back}
        </div>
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
        <div className={active === "tout" ? "gap-4 lg:columns-2" : ""}>
          {active === "traiter" && (
            <ActivityAsk activity={b.activity} est={est.id} editable={hasPermission(s.ctx, "compliance.manage")} />
          )}
          {(active === "tout" || active === "traiter") && todo.length > 0 && (
            <Group
              title="À traiter"
              count={todo.length}
              rows={active === "tout" ? todo.slice(0, TODO_MAX) : cut(todo)}
              more={active === "tout" && todo.length > TODO_MAX ? href("traiter") : undefined}
              amber
              {...common}
            />
          )}
          {active === "deposer" && (
            <Group title="À déposer" count={toDeposit.length} rows={cut(toDeposit)} amber {...common} />
          )}
          {active !== "traiter" &&
            active !== "deposer" &&
            (active === "tout" ? families : shown).map((f) => (
              <div key={f.code} className="mb-4 break-inside-avoid">
                {active === "tout" ? (
                  <PhoneFold label={`${f.label} (${f.rows.length})`}>
                    <Group
                      id={f.code}
                      title={f.label}
                      rows={f.rows.slice(0, FAMILY_MAX)}
                      count={f.rows.length}
                      more={f.rows.length > FAMILY_MAX ? href(f.code) : undefined}
                      moreLabel={`Voir les ${f.rows.length}`}
                      {...common}
                    />
                  </PhoneFold>
                ) : (
                  <Group id={f.code} title={f.label} rows={cut(f.rows)} count={f.rows.length} {...common} />
                )}
              </div>
            ))}
          {active !== "tout" && pager}
        </div>
      )}
    </AdminShell>
  );
}
