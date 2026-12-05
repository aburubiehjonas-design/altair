import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { ROLES, ROLE_LABEL, ROLE_PERMISSIONS, hasPermission, type Role } from "@/lib/auth/permissions";
import { AccessProfileError, getAccessProfile, listAccessProfiles } from "@/lib/services/access-profiles";
import { teamNames } from "@/lib/services/team";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { PermissionMatrix, TeamChecks } from "@/components/admin/permission-matrix";
import { deleteAccessProfileAction, installProfilesAction, saveAccessProfileAction } from "../member-actions";

export const metadata: Metadata = { title: "Profils d'accès" };

const input = "mt-1.5 h-10 w-full rounded-[10px] border border-border bg-field px-3 text-sm font-normal text-fg shadow-xs";
const secondary = "inline-flex h-9 items-center justify-center rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50";

/**
 * Profils d'accès (V2 §9) : modèles modifiables (« Responsable de salle », « Second de cuisine »…) appliqués en un clic
 * depuis la fiche d'accès d'un membre. Réservé au propriétaire.
 */
export default async function AccessProfilesPage({ searchParams }: { searchParams: Promise<{ p?: string; role?: string; ok?: string }> }) {
  const s = await requirePage("members.manage");
  if (s.ctx.role !== "owner") return <><PageHeader eyebrow="Administration" title="Profils d'accès" /><Alert tone="warning" title="Seul le propriétaire crée et modifie les profils d'accès." /></>;
  const sp = await searchParams;
  const [profiles, known] = await Promise.all([listAccessProfiles(s.ctx), hasPermission(s.ctx, "team.view") ? teamNames(s.ctx).catch(() => [] as string[]) : Promise.resolve([] as string[])]);
  let editing = null as Awaited<ReturnType<typeof getAccessProfile>> | null;
  if (sp.p && sp.p !== "nouveau") editing = await getAccessProfile(s.ctx, sp.p).catch((e) => { if (e instanceof AccessProfileError) return null; throw e; });
  const roles = ROLES.filter((r) => r !== "owner") as Role[];
  const role: Role = editing ? (editing.role as Role) : roles.includes(sp.role as Role) ? (sp.role as Role) : "manager";
  const showForm = !!editing || sp.p === "nouveau";
  return (
    <>
      <PageHeader eyebrow="Administration" title="Profils d'accès"
        description="Des modèles d'accès prêts à appliquer : partez d'un rôle, cochez ce que le profil peut voir, modifier, valider, supprimer, exporter, et les services couverts. Appliqué à une personne depuis sa fiche d'accès, il reste modifiable case par case."
        actions={<Link href="/administration" className="text-sm text-muted hover:text-fg">← Retour aux membres</Link>} />
      {sp.ok === "1" && <div className="mb-4"><Alert tone="success" title="Profil enregistré." /></div>}
      <div className="grid items-start gap-6 xl:grid-cols-[320px_1fr]">
        <Card>
          <CardTitle>Profils de l&apos;organisation</CardTitle>
          {!profiles.length ? <EmptyState title="Aucun profil pour l'instant">Ajoutez les profils prédéfinis (un par rôle et par métier), puis adaptez-les.</EmptyState> : (
            <ul className="divide-y divide-border text-sm">
              {profiles.map((p) => (
                <li key={p.id} className="py-2">
                  <Link href={`/administration/profils?p=${p.id}`} className={`font-medium hover:underline ${editing?.id === p.id ? "text-accent" : ""}`} data-access-profile={p.name}>{p.name}</Link>
                  <p className="text-xs text-muted">{ROLE_LABEL[p.role as Role]} · {p.permissions.length} droit(s){p.teams.length ? ` · ${p.teams.join(", ")}` : ""}</p>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Link href="/administration/profils?p=nouveau" className={secondary}>Nouveau profil</Link>
            <ActionForm action={installProfilesAction} submit="Ajouter les profils prédéfinis" className="space-y-0" buttonClass={secondary} />
          </div>
        </Card>
        {showForm ? (
          <div className="min-w-0 space-y-4">
            {!editing && (
              <form method="get" className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="p" value="nouveau" />
                <label className="text-[13px] font-medium">Partir du rôle
                  <select name="role" defaultValue={role} className="mt-1 block h-9 rounded-lg border border-border bg-surface px-2 text-sm">{roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
                </label>
                <button type="submit" className={secondary}>Charger ses droits</button>
              </form>
            )}
            <ActionForm key={editing?.id ?? `nouveau-${role}`} action={saveAccessProfileAction} hidden={{ profileId: editing?.id ?? "", role }} submit={editing ? "Enregistrer le profil" : "Créer le profil"} className="space-y-4">
              <Card>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-[13px] font-medium">Nom du profil
                    <input name="name" required maxLength={60} defaultValue={editing?.name ?? ""} placeholder="Responsable de salle" className={input} />
                  </label>
                  <p className="self-end text-sm">Rôle : <Badge tone="neutral">{ROLE_LABEL[role]}</Badge></p>
                  <label className="block text-[13px] font-medium sm:col-span-2">Description
                    <input name="description" maxLength={300} defaultValue={editing?.description ?? ""} className={input} />
                  </label>
                </div>
                <div className="mt-3"><TeamChecks value={editing?.teams ?? []} known={known} /></div>
              </Card>
              <PermissionMatrix checked={new Set<string>(editing?.permissions ?? ROLE_PERMISSIONS[role])} base={new Set<string>(ROLE_PERMISSIONS[role])} />
            </ActionForm>
            {editing && (
              <ActionForm action={deleteAccessProfileAction} hidden={{ profileId: editing.id }} submit="Supprimer ce profil" confirm={`Supprimer le profil « ${editing.name} » ? Les personnes qui l'ont reçu gardent leurs accès.`}
                className="space-y-0" buttonClass={`${secondary} text-muted hover:border-danger hover:text-danger`} />
            )}
          </div>
        ) : <Card><p className="text-sm text-muted">Choisissez un profil à modifier, ou créez-en un nouveau.</p></Card>}
      </div>
    </>
  );
}
