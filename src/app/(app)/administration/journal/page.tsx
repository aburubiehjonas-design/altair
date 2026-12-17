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
} from "@/lib/services/compliance/audit-journal";
import { Alert, Badge, Card, EmptyState, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { canDeleteStructure } from "@/lib/services/account/structure-deletion-rights";

export const metadata: Metadata = { title: "Journal d'audit" };

const field = "h-10 w-full rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs sm:w-auto";
const label = "mb-1.5 block text-meta font-medium text-fg/90";
const SOURCE_LABEL: Record<string, string> = { web: "Écran", systeme: "Automatique" };

function Json({ v }: { v: unknown }) {
  if (v === null || v === undefined) return <span className="text-muted">—</span>;
  return (
    <pre className="max-h-48 max-w-md overflow-auto whitespace-pre-wrap break-all rounded-lg bg-surface-2/70 p-2 text-xs leading-snug">
      {JSON.stringify(v, null, 1)}
    </pre>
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
    };
    for (const [k, v] of Object.entries({ ...keep, ...extra })) if (v) q.set(k, v);
    return q.toString();
  };
  const restricted = s.ctx.establishmentIds !== null;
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
      <Card className="mb-4">
        <form method="get" className="flex flex-wrap items-end gap-3" data-audit-filters>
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
              {opts.entityTypes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="j-act" className={label}>
              Action commençant par
            </label>
            <input
              id="j-act"
              name="action"
              defaultValue={f.action ?? ""}
              placeholder="ex. purchase"
              maxLength={60}
              className={field}
            />
          </div>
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
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Auteur</th>
                    <th scope="col">Action</th>
                    <th scope="col">Objet</th>
                    <th scope="col">Établissement</th>
                    <th scope="col">Motif</th>
                    <th scope="col">Détail</th>
                  </tr>
                </thead>
                <tbody>
                  {res.rows.map((r) => (
                    <tr key={r.id} data-audit-row={r.action} className="align-top">
                      <td className="num whitespace-nowrap text-xs">
                        {r.createdAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}
                        {r.chainSeq !== null && <span className="block text-muted">n° {r.chainSeq}</span>}
                      </td>
                      <td className="text-sm">
                        {r.who ?? (r.userId ? "Compte supprimé" : "Système")}
                        {r.source && (
                          <Badge className="ml-1" tone="neutral">
                            {SOURCE_LABEL[r.source] ?? r.source}
                          </Badge>
                        )}
                      </td>
                      <td>
                        <code className="text-xs">{r.action}</code>
                      </td>
                      <td className="text-xs text-muted">
                        {r.entityType}
                        {r.entityId && <span className="block break-all">{r.entityId}</span>}
                      </td>
                      <td className="text-xs">
                        {r.establishmentName ?? (r.establishmentId ? "Établissement supprimé" : "—")}
                      </td>
                      <td className="max-w-56 text-xs">{r.reason ?? "—"}</td>
                      <td className="text-xs">
                        {r.before !== null || r.after !== null || r.ip || r.userAgent ? (
                          <details>
                            <summary className="cursor-pointer text-accent">Avant / après</summary>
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
                            {(r.ip || r.userAgent) && (
                              <p className="mt-2 break-all text-muted">
                                {r.ip ? `IP ${r.ip}` : ""}
                                {r.ip && r.userAgent ? " · " : ""}
                                {r.userAgent ?? ""}
                              </p>
                            )}
                          </details>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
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
