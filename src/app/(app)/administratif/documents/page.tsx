import type { Metadata } from "next";
import Link from "next/link";
import { ChevronDown, ExternalLink } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { FAMILIES, pieceByCode, progressOf } from "@/lib/administratif/catalogue";
import { adminBoard, toHandle, type AdminDoc, type PieceView } from "@/lib/services/administratif/administratif-board";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, EmptyState, Input, Label, buttonClass } from "@/components/ui/primitives";
import { FilterChips } from "@/components/ui/filter-chips";
import { PhoneFold } from "@/components/ui/phone-fold";
import { pluriel } from "@/lib/format/pluriel";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { pickEstablishment } from "../../rh/rh-shell";
import { AdminShell, StateBadge, linkButton } from "../admin-shell";
import { archiveDocumentAction, saveDatesAction } from "./actions";
import { DepositForm } from "./deposit-form";

export const metadata: Metadata = { title: "Administratif · Documents" };
const TODO_MAX = 6;
const fr = (iso: string) => iso.split("-").reverse().join("/");

function DocRow({ d, est, manage }: { d: AdminDoc; est: string; manage: boolean }) {
  return (
    <li className="py-3" data-doc={d.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-sm">
          <span className="block break-words font-medium">{d.fileName ?? d.title}</span>
          <span className="block text-xs text-muted">
            {d.issuedOn ? `Daté du ${fr(d.issuedOn)}` : `Déposé le ${fr(d.createdOn)}`}
            {d.expiresOn ? ` · échéance ${fr(d.expiresOn)}` : ""}
          </span>
        </p>
        {d.fileName && (
          <a
            href={`/administratif/documents/fichier/${d.id}`}
            target="_blank"
            rel="noopener"
            className={buttonClass("secondary", "sm")}
          >
            Ouvrir
          </a>
        )}
      </div>
      {manage && (
        <div className="mt-2 flex flex-wrap items-start gap-2">
          <details>
            <summary className="inline-flex min-h-11 cursor-pointer items-center text-xs font-semibold text-accent lg:min-h-8">
              Changer les dates
            </summary>
            <ActionForm
              action={saveDatesAction}
              hidden={{ id: d.id, e: est }}
              submit="Enregistrer"
              className="mt-2 rounded-xl border border-border bg-surface-2/60 p-3"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor={`i-${d.id}`}>Date du document</Label>
                  <Input id={`i-${d.id}`} type="date" name="issuedOn" defaultValue={d.issuedOn ?? ""} />
                </div>
                <div>
                  <Label htmlFor={`x-${d.id}`}>Échéance</Label>
                  <Input id={`x-${d.id}`} type="date" name="expiresOn" defaultValue={d.expiresOn ?? ""} />
                </div>
              </div>
            </ActionForm>
          </details>
          <ActionForm
            action={archiveDocumentAction}
            hidden={{ id: d.id, e: est }}
            submit="Archiver"
            pending="…"
            confirm={`Archiver « ${d.fileName ?? d.title} » ? Il ne sera plus dans les dossiers de contrôle. Rien n'est effacé.`}
            buttonClass="inline-flex min-h-11 items-center px-2 text-xs font-semibold text-muted hover:text-danger lg:min-h-8"
          />
        </div>
      )}
    </li>
  );
}

function Piece({ p, est, manage, open }: { p: PieceView; est: string; manage: boolean; open: boolean }) {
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
          <StateBadge state={p.state} />
          <ChevronDown className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="border-t border-border bg-surface-2/40 px-4 py-3">
          <p className="text-xs text-muted">
            {held ? `Tenu dans : ${p.sourceLabel}. Rien à déposer ici, l'état se met à jour tout seul.` : p.hint}
          </p>
          {p.docs.length > 0 && (
            <ul className="divide-y divide-border">
              {p.docs.map((d) => (
                <DocRow key={d.id} d={d} est={est} manage={manage} />
              ))}
            </ul>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            {held ? (
              <Link href={p.href} className={linkButton()}>
                <ExternalLink className="h-4 w-4" aria-hidden />
                {p.source === "affichage"
                  ? "Préparer les affiches"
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

/** Administratif › Documents (v0.797) : les 40 pièces par famille, leur état, le dépôt et les échéances. */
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
  const manage = hasPermission(s.ctx, "documents.manage");
  const b = await adminBoard(s.ctx, est.id);
  const all = [...b.pieces, ...b.others];
  const p = progressOf(b.pieces.map((x) => x.state));
  const todo = toHandle(all);
  const families = [
    ...FAMILIES.map((f) => ({ ...f, rows: b.pieces.filter((x) => x.family === f.code) })),
    { code: "autres", label: "Autres documents", rows: b.others },
  ].filter((f) => f.rows.length);
  const view = String(sp.voir ?? "tout");
  const shown = families.filter((f) => view === "tout" || f.code === view);
  const active = view === "traiter" || shown.length ? view : "tout";
  const href = (v: string) => `/administratif/documents?e=${est.id}${v === "tout" ? "" : `&voir=${v}`}`;
  const common = { est: est.id, manage, open: false };
  return (
    <AdminShell
      path="/administratif/documents"
      title="Documents"
      description={`${pluriel(p.ready, "document")} à jour sur ${p.total}. Rappel 30 jours avant chaque échéance.`}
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
      <FilterChips
        label="Filtrer les documents"
        active={active}
        items={[
          { key: "tout", label: "Tout", count: all.length, href: href("tout") },
          { key: "traiter", label: "À traiter", count: todo.length, href: href("traiter") },
          ...families.map((f) => ({ key: f.code, label: f.label, href: href(f.code) })),
        ]}
      />
      {active === "traiter" && !todo.length ? (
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
