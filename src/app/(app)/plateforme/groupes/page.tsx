import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { listEstablishmentGroups } from "@/lib/services/account/establishment-groups";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, EmptyState, Input, Label, PageHeader, tableClass } from "@/components/ui/primitives";
import { createGroupAction } from "./actions";
import { PlatformTabs } from "../tabs";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Groupes d'établissements");
export const dynamic = "force-dynamic";

/**
 * Groupes d'établissements (v0.343) : l'administrateur réunit des établissements, même de comptes clients différents, et
 * donne à leurs gérants un seul identifiant pour tous. Super-administrateur seulement.
 */
export default async function GroupsPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const groups = await listEstablishmentGroups(s.user.id);
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="groupes" />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card className="p-0 sm:p-0">
          {groups.length === 0 ? (
            <div className="p-4">
              <EmptyState title="Aucun groupe">
                Créez un groupe, cochez ses établissements, puis ajoutez son gérant.
              </EmptyState>
            </div>
          ) : (
            <div className="overflow-x-auto p-2">
              <table className={tableClass} data-groupes>
                <thead>
                  <tr>
                    <th>Groupe</th>
                    <th>Établissements</th>
                    <th>Gérants</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((g) => (
                    <tr key={g.id}>
                      <td>
                        <Link href={`/plateforme/groupes/${g.id}`} className="font-medium text-fg hover:text-accent">
                          {g.name}
                        </Link>
                      </td>
                      <td className="text-muted">
                        {g.establishments.length ? g.establishments.map((e) => e.name).join(", ") : "—"}
                      </td>
                      <td className="text-muted">
                        {g.managers.length ? g.managers.map((m) => m.displayName).join(", ") : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card>
          <CardTitle>Nouveau groupe</CardTitle>
          <ActionForm action={createGroupAction} submit="Créer" pending="Création…">
            <div>
              <Label htmlFor="grp-name" required>
                Nom du groupe
              </Label>
              <Input id="grp-name" name="name" required minLength={2} maxLength={120} placeholder="Groupe AJM" />
            </div>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
