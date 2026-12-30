/** Journal d'administration : modules, filtres et export. */
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { auditFilterOptions, AUDIT_EXPORT_MAX } from "@/lib/services/compliance/audit-journal";
import { JOURNAL_MODULES, entityLabel } from "@/lib/compliance/journal-labels";
import { Badge, Card, buttonClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { field, label, type Filtres, type Params } from "./journal-commun";

export function ModulesJournal({ f, params }: { f: Filtres; params: Params }) {
  return (
    <nav
      aria-label="Modules"
      className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible"
      data-audit-modules
    >
      {[
        { code: "", label: "Tout" },
        { code: "reglages", label: "Réglages" },
        ...JOURNAL_MODULES,
        { code: "autres", label: "Autres" },
      ].map((m) => {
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
  );
}

export function FiltresJournal({
  f,
  params,
  opts,
  estOptions,
}: {
  f: Filtres;
  params: Params;
  opts: Awaited<ReturnType<typeof auditFilterOptions>>;
  estOptions: { id: string; name: string }[];
}) {
  const activeFilters = [f.from, f.to, f.establishmentId, f.userId, f.entityType, f.action].filter(Boolean).length;
  return (
    <Card className="mb-4 !py-2">
      <details className="group" open={activeFilters > 0} data-audit-filters-panel>
        <summary
          className="flex min-h-11 cursor-pointer list-none items-center gap-3 text-body font-semibold text-fg [&::-webkit-details-marker]:hidden"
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
          <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" />
        </summary>
        <form method="get" className="mt-3 flex flex-wrap items-end gap-3" data-audit-filters>
          <ChampsFiltres f={f} opts={opts} estOptions={estOptions} />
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
  );
}

function ChampsFiltres({
  f,
  opts,
  estOptions,
}: {
  f: Filtres;
  opts: Awaited<ReturnType<typeof auditFilterOptions>>;
  estOptions: { id: string; name: string }[];
}) {
  return (
    <>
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
    </>
  );
}
