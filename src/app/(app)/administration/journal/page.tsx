import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { ActionForm } from "@/components/ui/action-form";
import { verifyAuditChainAction } from "../member-actions";
import { lastChainCheck } from "@/lib/services/core/audit-chain";
import { listEstablishments } from "@/lib/services/account/structure";
import {
  auditFilterOptions,
  listAuditLog,
  parseAuditFilters,
  visibleEstablishments,
  AUDIT_EXPORT_MAX,
  auditAuthor,
  type ReadableAuditRow,
} from "@/lib/services/compliance/audit-journal";
import { JOURNAL_MODULES, entityLabel } from "@/lib/compliance/journal-labels";
import { Alert, Badge, Card, EmptyState, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { canDeleteStructure } from "@/lib/services/account/structure-deletion-rights";

export const metadata: Metadata = { title: "Journal et données" };

const field = "h-10 w-full rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs sm:w-auto";
const label = "mb-1.5 block text-meta font-medium text-fg/90";
const SOURCE_LABEL: Record<string, string> = { web: "Écran", systeme: "Automatique", assistance: "Assistance ALTAIR" };

function Json({ v }: { v: unknown }) {
  if (v === null || v === undefined) return <span className="text-muted">—</span>;
  return (
    <pre className="max-h-48 max-w-md overflow-auto whitespace-pre-wrap break-all rounded-lg bg-surface-2/70 p-2 text-xs leading-snug">
      {JSON.stringify(v, null, 1)}
    </pre>
  );
}

const when = (d: Date) => SHORT.format(d);
// Format créé une fois (PERF-13) : `toLocaleString` le recréait pour chacune des lignes affichées.
const SHORT = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
const author = (r: ReadableAuditRow) => auditAuthor(r);
const place = (r: ReadableAuditRow) => r.establishmentName ?? (r.establishmentId ? "Établissement supprimé" : null);

/** Ce qui s'est passé, en mots : action, objet nommé, informations changées. */
function What({ r }: { r: ReadableAuditRow }) {
  return (
    <>
      <span className="font-semibold text-fg" data-audit-label>
        {r.label}
      </span>
      {r.entityName && r.entityName !== author(r) && (
        <span className="text-fg/90" data-audit-entity-name>
          {" "}
          · {r.entityName}
        </span>
      )}
      {r.summary !== r.label && r.summary.includes("Modifié :") && (
        <span className="block text-meta text-muted">{r.summary.slice(r.summary.indexOf("Modifié :"))}</span>
      )}
    </>
  );
}

/** Détail technique replié : code d'origine, identifiant, avant / après, adresse IP. Rien n'est caché, seulement rangé. */
function TechDetail({ r }: { r: ReadableAuditRow }) {
  return (
    <details className="text-xs" data-audit-detail>
      <summary className="cursor-pointer text-accent">Détail technique</summary>
      <dl className="mt-2 grid gap-1 text-muted">
        <div>
          <dt className="inline font-semibold">Code : </dt>
          <dd className="inline">
            <code>{r.action}</code>
          </dd>
        </div>
        <div>
          <dt className="inline font-semibold">Objet : </dt>
          <dd className="inline break-all">
            {r.entityLabel}
            {r.entityLabel !== r.entityType ? ` (${r.entityType})` : ""}
            {r.entityId ? ` · ${r.entityId}` : ""}
          </dd>
        </div>
        {r.chainSeq !== null && (
          <div>
            <dt className="inline font-semibold">N° dans la chaîne : </dt>
            <dd className="inline">{r.chainSeq}</dd>
          </div>
        )}
      </dl>
      {(r.before !== null || r.after !== null) && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <div>
            <p className="mb-1 font-semibold">Avant</p>
            <Json v={r.before} />
          </div>
          <div>
            <p className="mb-1 font-semibold">Après</p>
            <Json v={r.after} />
          </div>
        </div>
      )}
      {(r.ip || r.userAgent) && (
        <p className="mt-2 break-all text-muted">
          {r.ip ? `IP ${r.ip}` : ""}
          {r.ip && r.userAgent ? " · " : ""}
          {r.userAgent ?? ""}
        </p>
      )}
    </details>
  );
}

/** Journal d'audit complet (TRA-003) : filtrable, paginé, avant / après, export CSV tracé. Droit « audit.view ». */
export default async function AuditJournalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("audit.view");
  const sp = await searchParams;
  const { page, ...f } = parseAuditFilters(sp);
  const [res, opts, ests, night] = await Promise.all([
    listAuditLog(s.ctx, f, page),
    auditFilterOptions(s.ctx),
    listEstablishments(s.ctx),
    lastChainCheck(s.ctx),
  ]);
  const estOptions = visibleEstablishments(
    s.ctx,
    ests.map(({ e }) => ({ id: e.id, name: e.name })),
  );
  const params = (extra: Record<string, string>) => {
    const q = new URLSearchParams();
    const keep: Record<string, string | null | undefined> = {
      du: f.from,
      au: f.to,
      etablissement: f.establishmentId,
      auteur: f.userId,
      objet: f.entityType,
      action: f.action,
      ligne: f.entityId,
      module: f.module,
    };
    for (const [k, v] of Object.entries({ ...keep, ...extra })) if (v) q.set(k, v);
    return q.toString();
  };
  const restricted = s.ctx.establishmentIds !== null;
  const activeFilters = [f.from, f.to, f.establishmentId, f.userId, f.entityType, f.action].filter(Boolean).length;
  // Mes données (AUTONOMIE-001/004, v0.416) : rangées ici depuis le lot 2 de l'audit Réglages (« Journal et données »).
  const mayDelete = await canDeleteStructure(s.ctx);
  return (
    <>
      <PageHeader
        eyebrow="Réglages"
        title="Journal et données"
        description="Qui a fait quoi, quand, où et pourquoi. Journal en ajout seul et chaîné : aucune ligne ne peut être modifiée ni supprimée. Les données personnelles y sont masquées."
      />
      {mayDelete && (
        <Card className="mb-4" data-my-data>
          <p className="mb-3 text-body font-semibold text-fg">
            Mes données{" "}
            <span className="text-meta font-normal text-muted">· toutes vos données, photos et documents compris</span>
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <a
              href="/administration/donnees/export"
              download
              className={buttonClass("secondary", "sm")}
              data-export-all
            >
              Tout télécharger (ZIP)
            </a>
            <Link
              href="/administration/donnees/conservation"
              className={buttonClass("secondary", "sm")}
              data-retention-link
            >
              Durées de conservation
            </Link>
            {s.ctx.role === "owner" && !s.org.isTest && (
              <Link
                href="/administration/fermer"
                className="inline-flex h-8 items-center rounded-btn border border-danger/25 px-3 text-meta font-semibold text-danger hover:bg-danger/8"
                data-close-account
              >
                {s.org.closureRequestedAt ? "Fermeture prévue…" : "Fermer mon compte…"}
              </Link>
            )}
          </div>
        </Card>
      )}
      <ActionForm
        action={verifyAuditChainAction}
        submit="Vérifier l'intégrité du journal"
        pending="Vérification…"
        className="mb-4"
        buttonClass="h-9 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
      />
      <p className="-mt-2 mb-4 text-xs text-muted" data-audit-night={night ? (night.ok ? "ok" : "ko") : "none"}>
        {!night ? (
          "Contrôle automatique chaque nuit : pas encore fait."
        ) : night.ok ? (
          <>
            Contrôle de la nuit du{" "}
            {night.checkedAt.toLocaleString("fr-FR", {
              timeZone: "Europe/Paris",
              dateStyle: "short",
              timeStyle: "short",
            })}{" "}
            : chaîne intacte, {pluriel(night.lines.toLocaleString("fr-FR"), "ligne")}.
          </>
        ) : (
          <span className="font-semibold text-danger">
            Contrôle de la nuit du{" "}
            {night.checkedAt.toLocaleString("fr-FR", {
              timeZone: "Europe/Paris",
              dateStyle: "short",
              timeStyle: "short",
            })}{" "}
            : {night.reason}
            {night.brokenSeq !== null ? ` (ligne n° ${night.brokenSeq})` : ""}. Prévenez l&apos;exploitant.
          </span>
        )}
      </p>
      {restricted && (
        <div className="mb-4">
          <Alert tone="info" title="Vous voyez les événements de vos établissements uniquement.">
            Les événements du compte (membres, sociétés, réglages) sont réservés aux accès à tous les établissements.
          </Alert>
        </div>
      )}
      {f.entityId && (
        <div className="mb-4" data-audit-row-filter>
          <Alert tone="info" title="Historique d'une seule fiche">
            Tous les événements de cette fiche, du plus récent au plus ancien.{" "}
            <Link
              href={`/administration/journal?${params({ ligne: "", objet: "" })}`}
              className="font-semibold text-accent hover:underline"
            >
              Voir tout le journal
            </Link>
          </Alert>
        </div>
      )}
      <nav
        aria-label="Modules"
        className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible"
        data-audit-modules
      >
        {[{ code: "", label: "Tout" }, ...JOURNAL_MODULES, { code: "autres", label: "Autres" }].map((m) => {
          const on = (f.module ?? "") === m.code;
          return (
            <Link
              key={m.code || "tout"}
              href={`/administration/journal?${params({ module: m.code, page: "" })}`}
              aria-current={on ? "page" : undefined}
              data-audit-module={m.code || "tout"}
              className={`inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-meta font-semibold ${
                on ? "border-accent bg-accent text-white" : "border-border bg-surface text-fg hover:bg-surface-2"
              }`}
            >
              {m.label}
            </Link>
          );
        })}
      </nav>
      <Card className="mb-4">
        <details open={activeFilters > 0} data-audit-filters-panel>
          <summary className="cursor-pointer text-body font-semibold text-fg" data-audit-filters-open>
            Filtrer ou exporter
            {activeFilters > 0 && (
              <Badge className="ml-2" tone="neutral">
                {pluriel(activeFilters, "filtre")}
              </Badge>
            )}
          </summary>
          <form method="get" className="mt-3 flex flex-wrap items-end gap-3" data-audit-filters>
            {f.entityId && <input type="hidden" name="ligne" value={f.entityId} />}
            <div>
              <label htmlFor="j-du" className={label}>
                Du
              </label>
              <input id="j-du" type="date" name="du" defaultValue={f.from ?? ""} className={field} />
            </div>
            <div>
              <label htmlFor="j-au" className={label}>
                Au
              </label>
              <input id="j-au" type="date" name="au" defaultValue={f.to ?? ""} className={field} />
            </div>
            <div>
              <label htmlFor="j-et" className={label}>
                Établissement
              </label>
              <select id="j-et" name="etablissement" defaultValue={f.establishmentId ?? ""} className={field}>
                <option value="">Tous</option>
                {estOptions.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="j-au2" className={label}>
                Auteur
              </label>
              <select id="j-au2" name="auteur" defaultValue={f.userId ?? ""} className={field}>
                <option value="">Tous</option>
                {opts.authors.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="j-obj" className={label}>
                Objet
              </label>
              <select id="j-obj" name="objet" defaultValue={f.entityType ?? ""} className={field}>
                <option value="">Tous</option>
                {opts.entityTypes
                  .map((t) => ({ t, l: entityLabel(t) }))
                  .sort((a, b) => a.l.localeCompare(b.l, "fr"))
                  .map(({ t, l }) => (
                    <option key={t} value={t}>
                      {l}
                    </option>
                  ))}
              </select>
            </div>
            {f.module && <input type="hidden" name="module" value={f.module} />}
            {f.action && <input type="hidden" name="action" value={f.action} />}
            <button type="submit" className={buttonClass("primary", "sm")}>
              Filtrer
            </button>
            <Link href="/administration/journal" className={buttonClass("secondary", "sm")}>
              Effacer
            </Link>
            <a
              href={`/administration/journal/export?${params({})}`}
              className={buttonClass("secondary", "sm")}
              data-audit-export
              title={`Fichier CSV des événements filtrés (${AUDIT_EXPORT_MAX.toLocaleString("fr-FR")} au plus). Le téléchargement est lui-même inscrit au journal.`}
            >
              Exporter en CSV
            </a>
          </form>
        </details>
      </Card>
      <Card>
        {res.total === 0 ? (
          <EmptyState title="Aucun événement ne correspond aux filtres." />
        ) : (
          <>
            <p className="mb-2 text-xs text-muted" data-audit-total={res.total}>
              {pluriel(res.total.toLocaleString("fr-FR"), "événement")}
              {res.total > AUDIT_EXPORT_MAX && (
                <span className="ml-2 font-semibold text-warning" data-audit-export-truncated>
                  L'export CSV ne contiendra que les {AUDIT_EXPORT_MAX.toLocaleString("fr-FR")} plus récents : resserrez
                  les filtres pour tout exporter.
                </span>
              )}
            </p>
            <ul className="divide-y divide-border md:hidden" data-audit-cards>
              {res.rows.map((r) => (
                <li key={r.id} className="py-3" data-audit-card={r.action} data-audit-row={r.action}>
                  <p className="text-body leading-snug">
                    <What r={r} />
                  </p>
                  <p className="mt-1 text-meta text-muted">
                    {author(r)} · {when(r.createdAt)}
                    {place(r) ? ` · ${place(r)}` : ""}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-1">
                    <Badge tone="neutral">{r.moduleLabel}</Badge>
                    {r.source && <Badge tone="neutral">{SOURCE_LABEL[r.source] ?? r.source}</Badge>}
                  </p>
                  {r.reason && <p className="mt-1 text-meta">Motif : {r.reason}</p>}
                  <div className="mt-1">
                    <TechDetail r={r} />
                  </div>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto md:block">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Auteur</th>
                    <th scope="col">Ce qui s&apos;est passé</th>
                    <th scope="col">Établissement</th>
                    <th scope="col">Motif</th>
                    <th scope="col">Détail</th>
                  </tr>
                </thead>
                <tbody>
                  {res.rows.map((r) => (
                    <tr key={r.id} data-audit-row={r.action} className="align-top">
                      <td className="num whitespace-nowrap text-xs">{when(r.createdAt)}</td>
                      <td className="text-sm">
                        {author(r)}
                        {r.source && (
                          <Badge className="ml-1" tone="neutral">
                            {SOURCE_LABEL[r.source] ?? r.source}
                          </Badge>
                        )}
                      </td>
                      <td className="max-w-md text-sm">
                        <What r={r} />
                        <span className="mt-1 block">
                          <Badge tone="neutral">{r.moduleLabel}</Badge>
                        </span>
                      </td>
                      <td className="text-xs">{place(r) ?? "—"}</td>
                      <td className="max-w-56 text-xs">{r.reason ?? "—"}</td>
                      <td className="min-w-40">
                        <TechDetail r={r} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {res.pages > 1 && (
              <nav className="mt-3 flex items-center gap-2 text-sm" aria-label="Pages">
                {res.page > 1 && (
                  <Link
                    className={buttonClass("secondary", "sm")}
                    href={`/administration/journal?${params({ page: String(res.page - 1) })}`}
                  >
                    Précédente
                  </Link>
                )}
                <span className="text-muted">
                  Page {res.page} sur {res.pages}
                </span>
                {res.page < res.pages && (
                  <Link
                    className={buttonClass("secondary", "sm")}
                    href={`/administration/journal?${params({ page: String(res.page + 1) })}`}
                  >
                    Suivante
                  </Link>
                )}
              </nav>
            )}
          </>
        )}
      </Card>
    </>
  );
}
