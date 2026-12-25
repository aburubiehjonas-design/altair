import { Fragment } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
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
import { TechDetail } from "./tech-detail";
import { canDeleteStructure } from "@/lib/services/account/structure-deletion-rights";
import { PhoneMore } from "@/components/ui/phone-more";

export const metadata: Metadata = { title: "Journal et données" };

const field = "h-10 w-full rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs sm:w-auto";
const label = "mb-1.5 block text-meta font-medium text-fg";
const SOURCE_LABEL: Record<string, string> = {
  web: "Écran",
  systeme: "Automatique",
  planificateur: "Automatique",
  tablette: "Tablette",
  assistance: "Assistance ALTAIR",
};

// Formats créés une fois (PERF-13) : `toLocaleString` les recréait pour chacune des lignes affichées.
const SHORT = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
const DAY = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "full" });
const HOUR = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", timeStyle: "short" });
const author = (r: ReadableAuditRow) => auditAuthor(r);
const place = (r: ReadableAuditRow) => r.establishmentName ?? (r.establishmentId ? "Établissement supprimé" : null);

const source = (r: ReadableAuditRow) => (r.source ? (SOURCE_LABEL[r.source] ?? r.source) : null);
/** Jour de la ligne, en titre au-dessus des événements de ce jour. */
const jour = (r: ReadableAuditRow | undefined) => (r ? DAY.format(r.createdAt) : null);

/** Ce qui s'est passé, en mots : action, objet nommé, informations changées. */
function What({ r }: { r: ReadableAuditRow }) {
  return (
    <>
      <span className="font-semibold text-fg" data-audit-label>
        {r.label}
      </span>
      {r.entityName && r.entityName !== author(r) && (
        <span className="text-fg" data-audit-entity-name>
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

/** Journal d'audit complet (TRA-003) : filtrable, paginé, avant / après, export CSV tracé. Droit « audit.view ». */
export default async function AuditJournalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("audit.view", { arret: true });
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
  const avecLieu = res.rows.some((r) => place(r) !== null);
  const mayDelete = await canDeleteStructure(s.ctx);
  return (
    <>
      <PageHeader
        eyebrow="Réglages"
        title="Journal et données"
        description="Qui a fait quoi, quand et pourquoi. Aucune ligne ne peut être modifiée ni supprimée."
      />
      <div className={`mb-4 grid gap-4 ${mayDelete ? "xl:grid-cols-2" : ""}`}>
        {mayDelete && (
          <Card data-my-data>
            <p className="mb-3 text-body font-semibold text-fg">
              Mes données{" "}
              <span className="text-meta font-normal text-muted">
                · toutes vos données, photos et documents compris
              </span>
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
                  {s.org.closureRequestedAt ? "Fermeture prévue…" : "Fermer le compte du restaurant…"}
                </Link>
              )}
            </div>
          </Card>
        )}
        <Card data-audit-integrity>
          <p className="text-body font-semibold text-fg">Contrôle du journal</p>
          <p className="mb-3 text-meta text-muted" data-audit-night={night ? (night.ok ? "ok" : "ko") : "none"}>
            {!night ? (
              "Contrôle automatique chaque nuit : pas encore fait."
            ) : night.ok ? (
              <>
                Contrôle de la nuit du {SHORT.format(night.checkedAt)} : chaîne intacte,{" "}
                {pluriel(night.lines.toLocaleString("fr-FR"), "ligne")}.
              </>
            ) : (
              <span className="font-semibold text-danger">
                Contrôle de la nuit du {SHORT.format(night.checkedAt)} : {night.reason}
                {night.brokenSeq !== null ? ` (ligne n° ${night.brokenSeq})` : ""}. Prévenez l&apos;exploitant.
              </span>
            )}
          </p>
          <ActionForm
            action={verifyAuditChainAction}
            submit="Vérifier l'intégrité du journal"
            pending="Vérification…"
            className="space-y-3"
            buttonClass={buttonClass("secondary", "sm")}
          />
        </Card>
      </div>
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
              className={`inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-meta font-semibold ${
                on
                  ? "border-accent/40 bg-accent-soft font-semibold text-accent"
                  : "border-border bg-surface text-fg hover:bg-surface-2"
              }`}
            >
              {m.label}
            </Link>
          );
        })}
      </nav>
      <Card className="mb-4">
        <details className="group" open={activeFilters > 0} data-audit-filters-panel>
          <summary
            className="flex cursor-pointer list-none items-center gap-3 text-body font-semibold text-fg [&::-webkit-details-marker]:hidden"
            data-audit-filters-open
          >
            <span className="min-w-0 flex-1">
              Filtrer ou exporter
              {activeFilters > 0 && (
                <Badge className="ml-2" tone="neutral">
                  {pluriel(activeFilters, "filtre")}
                </Badge>
              )}
            </span>
            <ChevronDown
              aria-hidden
              className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180"
            />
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
          <EmptyState title="Aucun événement ne correspond aux filtres.">
            Élargissez les dates ou retirez un filtre dans « Filtrer ou exporter ».
          </EmptyState>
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
            <PhoneMore count={res.rows.length} step={10}>
              <ul className="divide-y divide-border md:hidden" data-audit-cards>
                {res.rows.map((r, n) => (
                  <li key={r.id} className="py-3" data-audit-card={r.action} data-audit-row={r.action}>
                    {jour(r) !== jour(res.rows[n - 1]) && (
                      <p className="mb-2 text-meta font-semibold text-muted first-letter:uppercase" data-audit-day>
                        {jour(r)}
                      </p>
                    )}
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="min-w-0 text-body leading-snug">
                        <What r={r} />
                      </p>
                      <span className="num shrink-0 text-meta text-muted">{HOUR.format(r.createdAt)}</span>
                    </div>
                    <p className="mt-1 text-meta text-muted">
                      {[author(r), place(r), r.moduleLabel, source(r)].filter(Boolean).join(" · ")}
                    </p>
                    {r.reason && <p className="mt-1 text-meta">Motif : {r.reason}</p>}
                    <div className="mt-1">
                      <TechDetail id={r.id} />
                    </div>
                  </li>
                ))}
              </ul>
            </PhoneMore>
            <div className="hidden overflow-x-auto md:block">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th scope="col">Heure</th>
                    <th scope="col">Ce qui s&apos;est passé</th>
                    <th scope="col">Auteur</th>
                    {avecLieu && <th scope="col">Établissement</th>}
                    <th scope="col">Détail</th>
                  </tr>
                </thead>
                <tbody>
                  {res.rows.map((r, n) => (
                    <Fragment key={r.id}>
                      {jour(r) !== jour(res.rows[n - 1]) && (
                        <tr data-audit-day>
                          <th scope="colgroup" colSpan={avecLieu ? 5 : 4}>
                            <span className="inline-block first-letter:uppercase">{jour(r)}</span>
                          </th>
                        </tr>
                      )}
                      <tr data-audit-row={r.action} className="align-top">
                        <td className="num whitespace-nowrap text-muted">{HOUR.format(r.createdAt)}</td>
                        <td className="max-w-md">
                          <What r={r} />
                          <span className="block text-meta text-muted">
                            {r.moduleLabel}
                            {r.reason && <> · Motif : {r.reason}</>}
                          </span>
                        </td>
                        <td>
                          {author(r)}
                          {source(r) && <span className="block text-meta text-muted">{source(r)}</span>}
                        </td>
                        {avecLieu && <td>{place(r) ?? "—"}</td>}
                        <td className="min-w-40">
                          <TechDetail id={r.id} />
                        </td>
                      </tr>
                    </Fragment>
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
