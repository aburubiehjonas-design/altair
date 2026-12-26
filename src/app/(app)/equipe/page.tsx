import { Ensuite } from "@/components/ui/ensuite";
import type { Metadata } from "next";
import Link from "next/link";
import { Download, Plus, Search, Upload } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, hasPermission, type Role } from "@/lib/auth/permissions";
import { listEmployees, teamAccounts } from "@/lib/services/team/team-lecture";
import { CONTRACT_KINDS } from "@/lib/team/hr";
import { Alert, Badge, EmptyState, Input, Select, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { TeamFiltersForm } from "./filters-form";
import { InviteButton } from "./invite-button";
import { formatPhone } from "@/lib/contact";
import { connu } from "@/lib/format/dictionnaire";

export const metadata: Metadata = { title: "Équipe" };

/**
 * Liste Équipe (demande du porteur, 05/12/2026 : « comme la capture et rien d'autre ») : titre, registre unique du
 * personnel, ajout d'un collaborateur, recherche, 5 filtres et le tableau Collaborateur / Rôle / Email / Mobile /
 * Rattachement / Invitation. Les autres raccourcis (congés, demandes, mentions employeur, e-mails, accès groupés)
 * ne sont plus affichés ici ; leurs pages restent en place.
 */
const SORTS = { nom: "Tri par nom", prenom: "Tri par prénom", matricule: "Tri par matricule" } as const;
const STATUSES = {
  actifs: "Utilisateurs actifs",
  sortis: "Utilisateurs sortis",
  tous: "Tous les utilisateurs",
} as const;
const LEAD_ROLES: readonly Role[] = ["owner", "admin", "director", "manager"];
const initials = (a: string, b: string) => `${a.trim()[0] ?? ""}${b.trim()[0] ?? ""}`.toUpperCase() || "?";
const filterClass = "h-11 w-full rounded-full px-4 text-sm";

export default async function TeamPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const p = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const status = (connu(STATUSES, p("statut")) ? p("statut") : "actifs") as keyof typeof STATUSES;
  const sort = (connu(SORTS, p("tri")) ? p("tri") : "nom") as keyof typeof SORTS;
  const role = p("role");
  // Toutes les fiches de l'organisation (pour les nombres par établissement), puis la sélection.
  const all = await listEmployees(
    s.ctx,
    scope.establishments.map((e) => e.id),
    { status, kind: p("contrat") || undefined, q: p("q") || undefined },
  );
  const accounts = await teamAccounts(
    s.ctx,
    all.flatMap((r) => (r.employee.userId ? [r.employee.userId] : [])),
  );
  const roleOf = (userId: string | null) => (userId ? (accounts.get(userId)?.role ?? null) : null);
  const inScope = new Set(scope.establishmentIds);
  const rows = all
    .filter((r) => inScope.has(r.employee.establishmentId))
    .filter((r) => !role || (role === "aucun" ? !roleOf(r.employee.userId) : roleOf(r.employee.userId) === role))
    .sort((a, b) => {
      const x = a.employee,
        y = b.employee;
      if (sort === "matricule")
        return String(x.registryNumber).localeCompare(String(y.registryNumber), "fr", { numeric: true });
      const key = (e: typeof x) =>
        sort === "prenom" ? `${e.firstName} ${e.lastName}` : `${e.lastName} ${e.firstName}`;
      return key(x).localeCompare(key(y), "fr", { sensitivity: "base" });
    });
  const count = (id: string) => all.filter((r) => r.employee.establishmentId === id).length;
  const rolesPresent = [
    ...new Set(
      all.flatMap((r) => {
        const x = roleOf(r.employee.userId);
        return x ? [x] : [];
      }),
    ),
  ];
  const canManage = hasPermission(s.ctx, "team.manage");
  const registerHref = `/equipe/registre${scope.selection !== "all" ? `?e=${scope.selection}` : ""}`;
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-semibold leading-tight tracking-[-0.02em] text-fg sm:text-2xl">Équipe</h1>
        <div className="flex flex-wrap items-center gap-2 max-md:hidden">
          <a href={registerHref} className={buttonClass("secondary", "md")}>
            <Download className="h-4 w-4" aria-hidden /> Registre Unique du Personnel
          </a>
          {canManage && (
            <Link href="/equipe/importer" className={buttonClass("secondary", "md")} data-team-import-link>
              <Upload className="h-4 w-4" aria-hidden /> Importer
            </Link>
          )}
          {canManage && (
            <Link href="/equipe/nouveau" className={buttonClass("primary", "md")}>
              <Plus className="h-4 w-4" aria-hidden /> Ajouter un collaborateur
            </Link>
          )}
        </div>
      </div>
      {p("supprime") === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Fiche salarié supprimée." />
        </div>
      )}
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
      {!rows.length ? (
        <EmptyState
          title={status === "actifs" && !p("q") && !role && !p("contrat") ? "Aucun collaborateur" : "Aucun résultat"}
          action={
            canManage ? (
              <Link href="/equipe/nouveau" className={buttonClass("secondary", "sm")}>
                Ajouter un collaborateur
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Téléphone (UX-25) : une carte par salarié ; le tableau reste à l'ordinateur. */}
          <ul
            className="divide-y divide-border overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface md:hidden"
            data-team-cards
          >
            {rows.map(({ employee: e, establishmentName }) => {
              const r = roleOf(e.userId);
              const account = e.userId ? accounts.get(e.userId) : undefined;
              return (
                <li key={e.id}>
                  <Link
                    href={`/equipe/${e.id}`}
                    className="flex items-center gap-3 px-4 py-3 touch-manipulation hover:bg-surface-2/60"
                  >
                    <span
                      aria-hidden
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent-soft text-meta font-semibold text-accent"
                    >
                      {initials(e.firstName, e.lastName)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body font-semibold text-fg">
                        {e.firstName} {e.lastName.toUpperCase()}
                        {e.archivedAt ? " · sorti" : ""}
                      </span>
                      <span className="block truncate text-meta text-muted">
                        {establishmentName}
                        {e.team ? ` / ${e.team}` : ""} · {r ? ROLE_LABEL[r] : "Sans accès"}
                        {account ? (account.accepted ? " · invitation acceptée" : " · invitation envoyée") : ""}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="overflow-x-auto max-md:hidden" data-team-list>
            <Ensuite telephone>
              {/* Audit design D-17 (v0.754) : sur tablette, l'e-mail et le mobile partagent une colonne « Contact » ; le tableau
                tient dans l'écran sans défiler de côté, et rien n'est retiré. */}
              <table className="w-full min-w-[700px] border-separate border-spacing-0 text-sm xl:min-w-[860px]">
                <thead>
                  <tr className="text-left text-meta font-semibold text-fg">
                    <th className="rounded-l-full bg-surface-2 py-3.5 pl-6 pr-3">Collaborateur</th>
                    <th className="bg-surface-2 px-3 py-3.5">Rôle</th>
                    <th className="bg-surface-2 px-3 py-3.5">
                      <span className="xl:hidden">Contact</span>
                      <span className="max-xl:hidden">Email</span>
                    </th>
                    <th className="bg-surface-2 px-3 py-3.5 max-xl:hidden">Mobile</th>
                    <th className="bg-surface-2 px-3 py-3.5">Rattachement</th>
                    <th className="rounded-r-full bg-surface-2 py-3.5 pl-3 pr-6">Invitation</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ employee: e, establishmentName }) => {
                    const r = roleOf(e.userId);
                    const account = e.userId ? accounts.get(e.userId) : undefined;
                    const name = `${e.firstName} ${e.lastName}`;
                    return (
                      <tr key={e.id} className="[&>td]:border-b [&>td]:border-border">
                        <td className="min-w-40 py-3.5 pl-6 pr-3">
                          <div className="flex items-center gap-3">
                            <span
                              aria-hidden
                              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent-soft font-display text-meta font-bold text-accent"
                            >
                              {initials(e.firstName, e.lastName)}
                            </span>
                            <span className="min-w-0 [overflow-wrap:anywhere]">
                              <Link
                                href={`/equipe/${e.id}`}
                                className="font-medium text-fg underline-offset-2 hover:text-accent hover:underline"
                              >
                                {e.firstName} {e.lastName.toUpperCase()}
                              </Link>
                              {e.archivedAt && <Badge className="ml-2">Sorti</Badge>}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-3.5">
                          {r ? (
                            <Badge
                              tone={LEAD_ROLES.includes(r) ? "accent" : "neutral"}
                              className="rounded-2xl text-xs font-medium max-xl:whitespace-normal"
                            >
                              {ROLE_LABEL[r]}
                            </Badge>
                          ) : (
                            <span className="text-muted">Sans accès</span>
                          )}
                        </td>
                        <td className="min-w-40 px-3 py-3.5 [overflow-wrap:anywhere]">
                          {e.email ? (
                            <a href={`mailto:${e.email}`} className="hover:text-accent">
                              {/* Audit total v0.700 AX-22 (v0.702) : coupure après l'arobase plutôt qu'en plein mot. */}
                              {e.email.split("@")[0]}
                              <wbr />@{e.email.split("@").slice(1).join("@")}
                            </a>
                          ) : (
                            <span className="text-muted">Non renseigné</span>
                          )}
                          <span className="num mt-0.5 block whitespace-nowrap text-muted xl:hidden">
                            {e.phone ? (
                              <a href={`tel:${e.phone}`} className="hover:text-accent">
                                {formatPhone(e.phone)}
                              </a>
                            ) : (
                              "Mobile non renseigné"
                            )}
                          </span>
                        </td>
                        <td className="num whitespace-nowrap px-3 py-3.5 max-xl:hidden">
                          {e.phone ? (
                            <a href={`tel:${e.phone}`} className="hover:text-accent">
                              {formatPhone(e.phone)}
                            </a>
                          ) : (
                            <span className="text-muted">Non renseigné</span>
                          )}
                        </td>
                        <td className="px-3 py-3.5">
                          {establishmentName}
                          {e.team ? ` / ${e.team}` : ""}
                        </td>
                        <td className="py-3.5 pl-3 pr-6">
                          {account ? (
                            account.accepted ? (
                              <Badge tone="success" className="text-xs font-medium">
                                Acceptée
                              </Badge>
                            ) : (
                              <Badge tone="info" className="text-xs font-medium">
                                Envoyée
                              </Badge>
                            )
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              <Badge className="text-xs font-medium">Non envoyée</Badge>
                              {canManage && !e.archivedAt && e.email && <InviteButton employeeId={e.id} name={name} />}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Ensuite>
          </div>
        </>
      )}
      {/* Téléphone : actions secondaires sous la liste, « Ajouter » flottant au-dessus de la barre du bas. */}
      <div className="mt-6 flex flex-wrap gap-2 md:hidden">
        <a href={registerHref} className={buttonClass("secondary", "md")}>
          <Download className="h-4 w-4" aria-hidden /> Registre unique du personnel
        </a>
        {canManage && (
          <Link href="/equipe/importer" className={buttonClass("secondary", "md")}>
            <Upload className="h-4 w-4" aria-hidden /> Importer
          </Link>
        )}
      </div>
      {canManage && (
        <Link
          href="/equipe/nouveau"
          aria-label="Ajouter un collaborateur"
          className="fixed bottom-[calc(var(--tabbar-h)+1rem)] right-4 z-20 inline-flex h-14 items-center gap-2 rounded-full bg-accent px-5 font-semibold text-white shadow-lg md:hidden"
          data-team-add-fab
        >
          <Plus className="h-5 w-5" aria-hidden />
          Ajouter
        </Link>
      )}
      <div className="h-16 md:hidden" aria-hidden />
    </>
  );
}
