/** Page Équipe : recherche et filtres. */
import { Search } from "lucide-react";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { CONTRACT_KINDS } from "@/lib/team/hr";
import { Input, Select } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { TeamFiltersForm } from "./filters-form";
import { filterClass, SORTS, STATUSES } from "./equipe-commun";

type Fiches = Awaited<ReturnType<typeof listEmployees>>;

export function FiltresEquipe({
  scope,
  all,
  role,
  rolesPresent,
  status,
  sort,
  p,
}: {
  scope: Awaited<ReturnType<typeof loadScope>>;
  all: Fiches;
  role: string;
  rolesPresent: Role[];
  status: keyof typeof STATUSES;
  sort: keyof typeof SORTS;
  p: (k: string) => string;
}) {
  const count = (id: string) => all.filter((r) => r.employee.establishmentId === id).length;
  return (
    <TeamFiltersForm
      active={
        [
          scope.selection !== "all" && scope.establishments.length > 1,
          !!role,
          !!p("contrat"),
          status !== "actifs",
          sort !== "nom",
        ].filter(Boolean).length
      }
      search={
        <div className="relative">
          <label htmlFor="t-q" className="sr-only">
            Rechercher
          </label>
          <Search
            className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <Input
            id="t-q"
            name="q"
            type="search"
            defaultValue={p("q")}
            placeholder="Rechercher par prénom, nom ou matricule."
            className="h-11 w-full rounded-full pl-10 text-sm"
          />
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-[1.6fr_repeat(4,minmax(0,1fr))]">
        <div>
          <label htmlFor="t-e" className="sr-only">
            Établissement
          </label>
          <Select id="t-e" name="e" defaultValue={scope.selection} className={filterClass}>
            {scope.establishments.length > 1 && (
              <option value="all">
                Tous les établissements ({all.length} salarié{all.length > 1 ? "s" : ""})
              </option>
            )}
            {scope.establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name} ({count(e.id)} salarié{count(e.id) > 1 ? "s" : ""})
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="t-r" className="sr-only">
            Rôle
          </label>
          <Select id="t-r" name="role" defaultValue={role} className={filterClass}>
            <option value="">Tous les rôles</option>
            {rolesPresent.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
            <option value="aucun">Sans accès</option>
          </Select>
        </div>
        <div>
          <label htmlFor="t-c" className="sr-only">
            Type de contrat
          </label>
          <Select id="t-c" name="contrat" defaultValue={p("contrat")} className={filterClass}>
            <option value="">Tous les types de contrats</option>
            {CONTRACT_KINDS.map((k) => (
              <option key={k.code} value={k.code}>
                {k.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="t-s" className="sr-only">
            Statut
          </label>
          <Select id="t-s" name="statut" defaultValue={status} className={filterClass}>
            {Object.entries(STATUSES).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="t-o" className="sr-only">
            Tri
          </label>
          <Select id="t-o" name="tri" defaultValue={sort} className={filterClass}>
            {Object.entries(SORTS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </div>
      </div>
    </TeamFiltersForm>
  );
}
