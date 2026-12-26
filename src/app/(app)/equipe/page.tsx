import type { Metadata } from "next";
import Link from "next/link";
import { Download, Plus, Upload } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listEmployees, teamAccounts } from "@/lib/services/team/team-lecture";
import { Alert, EmptyState, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { connu } from "@/lib/format/dictionnaire";
import { SORTS, STATUSES } from "./equipe-commun";
import { FiltresEquipe } from "./equipe-filtres";
import { ListeEquipe } from "./equipe-liste";

export const metadata: Metadata = { title: "Équipe" };

/**
 * Liste Équipe (demande du porteur, 05/12/2026 : « comme la capture et rien d'autre ») : titre, registre unique du
 * personnel, ajout d'un collaborateur, recherche, 5 filtres et le tableau Collaborateur / Rôle / Email / Mobile /
 * Rattachement / Invitation. Les autres raccourcis (congés, demandes, mentions employeur, e-mails, accès groupés)
 * ne sont plus affichés ici ; leurs pages restent en place.
 */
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
      <FiltresEquipe
        scope={scope}
        all={all}
        role={role}
        rolesPresent={rolesPresent}
        status={status}
        sort={sort}
        p={p}
      />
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
        <ListeEquipe
          canManage={canManage}
          lignes={rows.map(({ employee, establishmentName }) => ({
            employee,
            establishmentName,
            r: roleOf(employee.userId),
            account: employee.userId ? accounts.get(employee.userId) : undefined,
          }))}
        />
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
