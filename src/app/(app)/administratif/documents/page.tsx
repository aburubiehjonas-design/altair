import type { Metadata } from "next";
import Link from "next/link";
import { ChevronDown, ExternalLink, Search } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { FAMILIES, pieceByCode, progressOf } from "@/lib/administratif/catalogue";
import { adminBoard, toHandle, type AdminDoc, type PieceView } from "@/lib/services/administratif/administratif-board";
import { documentsContaining } from "@/lib/services/administratif/administratif-contenu";
import { documentExtras, type DocumentExtra } from "@/lib/services/administratif/administratif-documents";
import { listDocuments } from "@/lib/services/finance/business-docs";
import { plain } from "@/lib/administratif/read-document";
import { cents } from "@/lib/administratif/objectives";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, EmptyState, Input, Label, buttonClass } from "@/components/ui/primitives";
import { FilterChips } from "@/components/ui/filter-chips";
import { PhoneFold } from "@/components/ui/phone-fold";
import { pluriel } from "@/lib/format/pluriel";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { pickEstablishment } from "../../rh/rh-shell";
import { AdminShell, StateBadge, linkButton } from "../admin-shell";
import { archiveDocumentAction, editDocumentAction, restoreDocumentAction } from "./actions";
import { DepositForm } from "./deposit-form";

export const metadata: Metadata = { title: "Administratif · Documents" };
const TODO_MAX = 6;
const fr = (iso: string) => iso.split("-").reverse().join("/");

type Extras = Map<string, DocumentExtra>;
const file = (id: string, version?: string) =>
  `/administratif/documents/fichier/${id}${version ? `?v=${version}` : ""}`;
const summaryLink =
  "inline-flex min-h-11 cursor-pointer items-center text-xs font-semibold text-accent lg:min-h-8 rounded-btn";

function DocRow({ d, extra, est, manage }: { d: AdminDoc; extra?: DocumentExtra; est: string; manage: boolean }) {
  const about = [
    d.party,
    d.reference && `réf. ${d.reference}`,
    extra?.annualCost && `${cents(extra.annualCost)} par an`,
  ]
    .filter(Boolean)
    .join(" · ");
  const field = (name: string) => `${name}-${d.id}`;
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
          <a href={file(d.id)} target="_blank" rel="noopener" className={buttonClass("secondary", "sm")}>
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
          <details className="open:basis-full">
            <summary className={summaryLink}>Modifier</summary>
            <ActionForm
              action={editDocumentAction}
              hidden={{ id: d.id, e: est }}
              submit="Enregistrer"
              className="mt-2 rounded-xl border border-border bg-surface p-3"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Label htmlFor={field("t")} required>
                    Nom du document
                  </Label>
                  <Input id={field("t")} name="title" required minLength={2} maxLength={120} defaultValue={d.title} />
                </div>
                <div>
                  <Label htmlFor={field("p")}>Prestataire ou organisme</Label>
                  <Input id={field("p")} name="party" maxLength={120} defaultValue={d.party ?? ""} />
                </div>
                <div>
                  <Label htmlFor={field("r")}>Référence ou numéro de contrat</Label>
                  <Input id={field("r")} name="reference" maxLength={80} defaultValue={d.reference ?? ""} />
                </div>
                <div>
                  <Label htmlFor={field("i")}>Date du document</Label>
                  <Input id={field("i")} type="date" name="issuedOn" defaultValue={d.issuedOn ?? ""} />
                </div>
                <div>
                  <Label htmlFor={field("x")}>Échéance</Label>
                  <Input id={field("x")} type="date" name="expiresOn" defaultValue={d.expiresOn ?? ""} />
                </div>
                <div>
                  <Label htmlFor={field("n")}>Préavis à envoyer avant le</Label>
                  <Input id={field("n")} type="date" name="noticeOn" defaultValue={d.noticeOn ?? ""} />
                </div>
                <div>
                  <Label htmlFor={field("d")}>Me prévenir (jours avant)</Label>
                  <Input
                    id={field("d")}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={365}
                    name="reminderDays"
                    defaultValue={d.reminderDays}
                  />
                </div>
                <div>
                  <Label htmlFor={field("c")}>Montant par an, TTC (€)</Label>
                  <Input
                    id={field("c")}
                    name="annualCost"
                    inputMode="decimal"
                    placeholder="1 250,00"
                    defaultValue={extra?.annualCost?.replace(".", ",") ?? ""}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor={field("o")}>Notes</Label>
                  <textarea
                    id={field("o")}
                    name="notes"
                    rows={3}
                    maxLength={2000}
                    defaultValue={extra?.notes ?? ""}
                    className="w-full rounded-btn border border-border bg-field px-3 py-2 text-sm text-fg shadow-xs"
                  />
                </div>
              </div>
            </ActionForm>
          </details>
          <ActionForm
            action={archiveDocumentAction}
            hidden={{ id: d.id, e: est }}
            submit="Archiver"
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
function Archives({ rows, est, manage }: { rows: Archived[]; est: string; manage: boolean }) {
  if (!rows.length)
    return (
      <Card>
        <p className="text-sm text-muted">Aucun document archivé ici.</p>
      </Card>
    );
  return (
    <Card data-archives>
      <CardTitle>Archives ({rows.length})</CardTitle>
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
                <a href={file(d.id)} target="_blank" rel="noopener" className={buttonClass("secondary", "sm")}>
                  Ouvrir
                </a>
              )}
              {manage && !d.replacedById && (
                <ActionForm
                  action={restoreDocumentAction}
                  hidden={{ id: d.id, e: est }}
                  submit="Remettre en place"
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

function Piece({
  p,
  est,
  manage,
  open,
  extras,
}: {
  p: PieceView;
  est: string;
  manage: boolean;
  open: boolean;
  extras: Extras;
}) {
  const held = p.source !== "document";
  const def = pieceByCode(p.code);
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
            {held ? `Tenu dans : ${p.sourceLabel}. Rien à déposer ici, l'état se met à jour tout seul.` : p.hint}
          </p>
          {p.docs.length > 0 && (
            <ul className="divide-y divide-border">
              {p.docs.map((d) => (
                <DocRow key={d.id} d={d} extra={extras.get(d.id)} est={est} manage={manage} />
              ))}
            </ul>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            {held ? (
              <Link href={p.href} className={linkButton()}>
                <ExternalLink className="h-4 w-4" aria-hidden />
                {p.source === "affichage"
                  ? "Préparer les affiches"
                  : p.source === "registre"
                    ? "Ouvrir le registre"
                    : `Ouvrir dans ${p.source === "haccp" ? "HACCP" : "RH"}`}
              </Link>
            ) : (
              manage &&
              p.state !== "reserve" &&
              def && (
                <Link href={p.href} className={linkButton()}>
                  {!p.docs.length ? "Déposer" : def.many ? "Ajouter un fichier" : "Remplacer"}
                </Link>
              )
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
  ...rest
}: {
  id?: string;
  title: string;
  rows: PieceView[];
  amber?: boolean;
  count?: number;
  /** Lien vers la liste entière quand seules les premières lignes sont montrées. */
  more?: string;
  est: string;
  manage: boolean;
  open: boolean;
  extras: Extras;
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
          Voir les {count} à traiter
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
  const families = [
    ...FAMILIES.map((f) => ({ ...f, rows: b.pieces.filter((x) => x.family === f.code) })),
    { code: "autres", label: "Autres documents", rows: b.others },
  ].filter((f) => f.rows.length);
  const q = String(sp.q ?? "")
    .trim()
    .slice(0, 80);
  const words = plain(q).split(" ").filter(Boolean);
  const matches = (...texts: (string | null | undefined)[]) => {
    const t = plain(texts.filter(Boolean).join(" "));
    return words.every((w) => t.includes(w));
  };
  // Lien direct vers un document (recherche générale, notification) : sa pièce s'affiche seule, ouverte.
  const wanted = String(sp.doc ?? "");
  const target = wanted ? all.find((x) => x.docs.some((d) => d.id === wanted)) : undefined;
  const archives =
    sees && (sp.voir === "archives" || (wanted && !target) || q)
      ? (await listDocuments(s.ctx, { selection: est.id, archived: true }, todayParis())).rows
      : [];
  const archived = wanted && !target ? archives.filter((d) => d.id === wanted) : [];
  const inside = words.length ? await documentsContaining(s.ctx, est.id, words) : new Set<string>();
  const found = all.filter(
    (x) =>
      matches(x.label, x.hint, ...x.docs.flatMap((d) => [d.title, d.fileName, d.party, d.reference])) ||
      x.docs.some((d) => inside.has(d.id)),
  );
  const foundArchives = archives.filter((d) => inside.has(d.id) || matches(d.title, d.fileName, d.party, d.reference));
  // Pourquoi un document sort alors que son nom ne dit rien du mot cherché.
  const byContent = [
    ...found.flatMap((x) =>
      matches(x.label, x.hint, ...x.docs.flatMap((d) => [d.title, d.fileName, d.party, d.reference])) ? [] : x.docs,
    ),
    ...foundArchives.filter((d) => !matches(d.title, d.fileName, d.party, d.reference)),
  ].filter((d) => inside.has(d.id));
  const view = String(sp.voir ?? "tout");
  const shown = families.filter((f) => view === "tout" || f.code === view);
  const active = view === "traiter" || (sees && view === "archives") || shown.length ? view : "tout";
  const href = (v: string) => `/administratif/documents?e=${est.id}${v === "tout" ? "" : `&voir=${v}`}`;
  const common = { est: est.id, manage, open: false, extras };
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
          key={`${est.id}-${String(sp.piece ?? "")}`}
          establishmentId={est.id}
          initial={String(sp.piece ?? "")}
          families={FAMILIES.map((f) => ({
            label: f.label,
            pieces: b.pieces
              .filter((x) => x.family === f.code && x.source === "document")
              .map((x) => ({
                code: x.code,
                label: x.label,
                many: !!pieceByCode(x.code)?.many,
                has: x.docs.length > 0,
              })),
          })).filter((f) => f.pieces.length)}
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
          ...families.map((f) => ({ key: f.code, label: f.label, href: href(f.code) })),
          ...(sees ? [{ key: "archives", label: "Archives", href: href("archives") }] : []),
        ]}
      />
      {q ? (
        <div className="space-y-4" data-doc-results>
          {byContent.length > 0 && (
            <p className="text-sm text-muted" data-doc-content>
              Mot trouvé dans le texte du fichier : {byContent.map((d) => d.title).join(", ")}.
            </p>
          )}
          {found.length > 0 && <Group title={`Résultats pour « ${q} »`} rows={found} {...common} />}
          {foundArchives.length > 0 && <Archives rows={foundArchives} est={est.id} manage={manage} />}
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
        <Archives rows={archives} est={est.id} manage={manage} />
      ) : active === "traiter" && !todo.length ? (
        <Card>
          <p className="text-sm text-muted">Tout est à jour.</p>
        </Card>
      ) : (
        <div className={active === "tout" ? "gap-4 lg:columns-2" : ""}>
          {(active === "tout" || active === "traiter") && todo.length > 0 && (
            <Group
              title="À traiter"
              count={todo.length}
              rows={active === "tout" ? todo.slice(0, TODO_MAX) : todo}
              more={active === "tout" && todo.length > TODO_MAX ? href("traiter") : undefined}
              amber
              {...common}
            />
          )}
          {active !== "traiter" &&
            (active === "tout" ? families : shown).map((f) => (
              <div key={f.code} className="mb-4 break-inside-avoid">
                {active === "tout" ? (
                  <PhoneFold label={`${f.label} (${f.rows.length})`}>
                    <Group id={f.code} title={f.label} rows={f.rows} {...common} />
                  </PhoneFold>
                ) : (
                  <Group id={f.code} title={f.label} rows={f.rows} {...common} />
                )}
              </div>
            ))}
        </div>
      )}
    </AdminShell>
  );
}
