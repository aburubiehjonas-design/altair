/** Journal d'administration : événements par jour, en cartes au téléphone et en tableau à l'ordinateur. */
import { Fragment } from "react";
import Link from "next/link";
import { listAuditLog, AUDIT_EXPORT_MAX, type ReadableAuditRow } from "@/lib/services/compliance/audit-journal";
import { buttonClass, tableClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { TechDetail } from "./tech-detail";
import { PhoneMore } from "@/components/ui/phone-more";
import { author, HOUR, jour, place, source, type Params } from "./journal-commun";

type Resultat = Awaited<ReturnType<typeof listAuditLog>>;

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

export function ListeJournal({ res, params }: { res: Resultat; params: Params }) {
  return (
    <>
      <p className="mb-2 text-xs text-muted" data-audit-total={res.total}>
        {pluriel(res.total.toLocaleString("fr-FR"), "événement")}
        {res.total > AUDIT_EXPORT_MAX && (
          <span className="ml-2 font-semibold text-warning" data-audit-export-truncated>
            L'export CSV ne contiendra que les {AUDIT_EXPORT_MAX.toLocaleString("fr-FR")} plus récents : resserrez les
            filtres pour tout exporter.
          </span>
        )}
      </p>
      <CartesJournal res={res} />
      <TableauJournal res={res} />
      {res.pages > 1 && <PagesJournal res={res} params={params} />}
    </>
  );
}

function CartesJournal({ res }: { res: Resultat }) {
  return (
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
            {r.reason && <p className="mt-1 text-meta">Motif : {r.reason}</p>}
            <div className="mt-1 flex flex-wrap items-start justify-between gap-x-3">
              <p className="min-w-0 flex-1 text-meta text-muted">
                {[author(r), place(r), r.moduleLabel, source(r)].filter(Boolean).join(" · ")}
              </p>
              <TechDetail id={r.id} />
            </div>
          </li>
        ))}
      </ul>
    </PhoneMore>
  );
}

function TableauJournal({ res }: { res: Resultat }) {
  const avecLieu = res.rows.some((r) => place(r) !== null);
  return (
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
  );
}

function PagesJournal({ res, params }: { res: Resultat; params: Params }) {
  return (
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
  );
}
