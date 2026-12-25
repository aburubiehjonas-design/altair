import { uneLigne } from "@/lib/platform/texte";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, Plus, Store, UserRound } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { listEstablishmentGroups } from "@/lib/services/account/establishment-groups";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, Input, Label, buttonClass } from "@/components/ui/primitives";
import { Pager } from "@/components/ui/pager";
import { groupMatches } from "@/lib/platform/group-search";
import { pageParam, param } from "@/lib/web/params";
import { pluriel } from "@/lib/format/pluriel";
import { createGroupAction } from "./actions";
import { AdminDialog } from "../admin-dialog";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Groupes d'établissements");
export const dynamic = "force-dynamic";

/** Groupes par page (C14-042) : 150 groupes faisaient 53 écrans de téléphone. */
const PER_PAGE = 24;

/**
 * Groupes d'établissements (v0.343, refonte v0.660) : l'administrateur réunit des établissements, même de comptes clients
 * différents, et donne à leurs gérants un seul identifiant pour tous. Une carte par groupe : ses établissements, ses
 * comptes clients et ses gérants. Super-administrateur seulement.
 */
export default async function GroupsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const all = await listEstablishmentGroups(s.user.id);
  const sp = await searchParams;
  const q = uneLigne(param(sp.q)).slice(0, 100);
  const found = q ? all.filter((g) => groupMatches(g, q)) : all;
  const pages = Math.max(1, Math.ceil(found.length / PER_PAGE));
  const page = Math.min(pages, pageParam(sp.page));
  const groups = found.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const href = (n: number) => {
    const u = new URLSearchParams({ ...(q && { q }), ...(n > 1 && { page: String(n) }) }).toString();
    return `/plateforme/groupes${u ? `?${u}` : ""}`;
  };
  const create = (
    <AdminDialog
      id="nouveau-groupe"
      title="Nouveau groupe"
      triggerClass={buttonClass("primary", "md") + " h-11 gap-2 px-4"}
      trigger={
        <>
          <Plus className="h-4 w-4" aria-hidden />
          Nouveau groupe
        </>
      }
    >
      <ActionForm uneFois action={createGroupAction} submit="Créer" pending="Création…">
        <div>
          <Label htmlFor="grp-name" required>
            Nom du groupe
          </Label>
          <Input id="grp-name" name="name" required minLength={2} maxLength={120} placeholder="Groupe AJM" />
        </div>
        <p className="text-xs text-muted">Ensuite : cochez ses établissements, puis ajoutez son gérant.</p>
      </ActionForm>
    </AdminDialog>
  );
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          {pluriel(all.length, "groupe")} · un identifiant de gérant pour plusieurs établissements, même de comptes
          clients différents.
        </p>
        {create}
      </div>
      {all.length > PER_PAGE && (
        <form method="get" className="mb-4 flex gap-2" role="search">
          <Input
            name="q"
            type="search"
            defaultValue={q}
            maxLength={100}
            aria-label="Rechercher un groupe"
            placeholder="Groupe, client, restaurant ou gérant"
            className="min-w-0 flex-1"
          />
          <button type="submit" className={`${buttonClass("secondary", "sm")} h-10 shrink-0 pointer-coarse:h-11`}>
            Rechercher
          </button>
        </form>
      )}
      {q && (
        <p className="mb-3 text-sm text-muted" role="status">
          {pluriel(found.length, "groupe trouvé", "groupes trouvés")} pour « {q} » ·{" "}
          <Link href="/plateforme/groupes" className="text-accent hover:underline">
            Tout afficher
          </Link>
        </p>
      )}
      {all.length > 0 && found.length === 0 ? (
        <EmptyState title="Aucun groupe ne correspond" />
      ) : groups.length === 0 ? (
        <EmptyState title="Aucun groupe">
          Créez un groupe, cochez ses établissements, puis ajoutez son gérant.
        </EmptyState>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-groupes>
          {groups.map((g) => {
            const clients = [...new Set(g.establishments.map((e) => e.organizationName))];
            return (
              <li key={g.id}>
                <Card className="h-full p-0!">
                  <Link
                    href={`/plateforme/groupes/${g.id}`}
                    className="flex h-full flex-col gap-3 rounded-[var(--radius-card)] p-4 hover:bg-surface-2/60"
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-fg">{g.name}</span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                    </span>
                    <span className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                      <span className="inline-flex items-center gap-1">
                        <Store className="h-3.5 w-3.5" aria-hidden />
                        {pluriel(g.establishments.length, "établissement")} ·{" "}
                        {pluriel(clients.length, "compte client", "comptes clients")}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <UserRound className="h-3.5 w-3.5" aria-hidden />
                        {pluriel(g.managers.length, "gérant")}
                      </span>
                    </span>
                    <span className="text-sm">
                      <span className="block text-xs text-muted">Établissements</span>
                      <span className="line-clamp-2">
                        {g.establishments.length ? g.establishments.map((e) => e.name).join(", ") : "Aucun"}
                      </span>
                    </span>
                    <span className="text-sm">
                      <span className="block text-xs text-muted">Gérants</span>
                      <span className="line-clamp-2">
                        {g.managers.length ? g.managers.map((m) => m.displayName).join(", ") : "Aucun"}
                      </span>
                    </span>
                  </Link>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      <Pager page={page} pages={pages} href={href} label="Pages des groupes" className="mt-5" />
    </>
  );
}
