/** Compteurs de congés : restaurant, contrats et recherche. */
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import { type ContractFilter } from "@/lib/services/team/leave";
import { Input } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { FILTERS } from "./conges-commun";

export function FiltresConges({
  scope,
  filter,
  q,
}: {
  scope: Awaited<ReturnType<typeof loadScope>>;
  filter: ContractFilter;
  q: string;
}) {
  return (
    <form method="get" action="/equipe/conges" className="mb-4 grid grid-cols-2 items-end gap-2 sm:flex" role="search">
      <div className="min-w-0">
        <label htmlFor="l-e" className="mb-1.5 block text-meta font-medium text-fg">
          Établissement
        </label>
        <select
          id="l-e"
          name="e"
          defaultValue={scope.selection}
          className="h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
        >
          {scope.establishments.length > 1 && <option value="all">Tous les établissements</option>}
          {scope.establishments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </div>
      <div className="min-w-0">
        <label htmlFor="l-c" className="mb-1.5 block text-meta font-medium text-fg">
          Contrats
        </label>
        <select
          id="l-c"
          name="c"
          defaultValue={filter}
          className="h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
        >
          {FILTERS.map((f) => (
            <option key={f.code} value={f.code}>
              {f.label}
            </option>
          ))}
        </select>
      </div>
      <div className="min-w-0 flex-1">
        <label htmlFor="l-q" className="mb-1.5 block text-meta font-medium text-fg">
          Rechercher
        </label>
        <Input id="l-q" name="q" defaultValue={q} placeholder="Nom, équipe…" className="w-full" />
      </div>
      <SubmitOnChange />
      <button
        type="submit"
        className="h-10 rounded-btn border border-border px-4 text-sm bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
      >
        Afficher
      </button>
    </form>
  );
}
