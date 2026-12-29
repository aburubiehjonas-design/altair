/** Listes de la page Administratif › Documents (découpée au tour 124 de l'audit 360°, chantier 12). */
import Link from "next/link";
import { ChevronDown, ExternalLink } from "lucide-react";
import { pieceByCode } from "@/lib/administratif/catalogue";
import { type AdminDoc, type PieceView } from "@/lib/services/administratif/administratif-board";
import { type DocumentExtra } from "@/lib/services/administratif/administratif-documents";
import { listDocuments } from "@/lib/services/finance/business-docs-lecture";
import { cents } from "@/lib/administratif/objectives";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { PhoneFold } from "@/components/ui/phone-fold";
import { pluriel } from "@/lib/format/pluriel";
import { cn } from "@/components/ui/cn";
import { StateBadge, linkButton } from "../admin-shell";
import { archiveDocumentAction, restoreDocumentAction } from "./actions";
import { EditDocument } from "./edit-document";
import { summaryLink } from "./summary-link";

const TODO_MAX = 6;
/** Au-delà, la suite est à la page suivante : 400 documents d'un coup pesaient 3 Mo et 28 écrans de téléphone. */
export const PER_PAGE = 30;
/** Aperçu d'une famille sur la page « Tout ». Les 42 pièces du catalogue tiennent dessous : seuls les ajouts libres débordent. */
const FAMILY_MAX = 15;
export const fr = (iso: string) => iso.split("-").reverse().join("/");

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
export function Archives({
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

export function Group({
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

/** Ce que toutes les listes partagent. */
interface Common {
  est: string;
  manage: boolean;
  open: boolean;
  extras: Extras;
  ouvrir: Ouvrir;
}
type Cut = <T>(rows: readonly T[]) => T[];

/** Résultats d'une recherche : pièces, puis archives. */
export function Resultats({
  q,
  found,
  foundArchives,
  byContent,
  cut,
  pager,
  back,
  common,
}: {
  q: string;
  found: PieceView[];
  foundArchives: Archived[];
  /** Trouvés par le texte du fichier seulement. */ byContent: { title: string }[];
  cut: Cut;
  pager: React.ReactNode;
  back: React.ReactNode;
  common: Common;
}) {
  return (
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
          est={common.est}
          manage={common.manage}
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
  );
}

type Family = { code: string; label: string; rows: PieceView[] };
/** Listes de la page : tout, à traiter, à déposer ou une famille. */
export function Listes({
  active,
  families,
  todo,
  toDeposit,
  cut,
  href,
  pager,
  ask,
  common,
}: {
  active: string;
  families: Family[];
  todo: PieceView[];
  toDeposit: PieceView[];
  cut: Cut;
  href: (view: string) => string;
  pager: React.ReactNode;
  ask: React.ReactNode;
  common: Common;
}) {
  return (
    <div className={active === "tout" ? "gap-4 lg:columns-2" : ""}>
      {active === "traiter" && ask}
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
        families.map((f) => (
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
  );
}
