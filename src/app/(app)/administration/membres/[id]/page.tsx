import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, hasPermission } from "@/lib/auth/permissions";
import { MemberError, getMemberAccess } from "@/lib/services/members";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { applyProfileAction, resetMemberPermissionsAction, setMemberPermissionsAction, setMemberTeamsAction } from "../../member-actions";
import { listAccessProfiles } from "@/lib/services/access-profiles";
import { teamNames } from "@/lib/services/team";
import { PermissionMatrix, TeamChecks } from "@/components/admin/permission-matrix";
import { profilesForRole } from "@/lib/auth/job-profiles";

export const metadata: Metadata = { title: "Accès d'un membre" };

export default async function MemberAccessPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("members.manage");
  const { id } = await params;
  if (s.ctx.role !== "owner") {
    return <><PageHeader eyebrow="Administration" title="Accès personnalisés" /><Alert tone="warning" title="Seul le propriétaire ajoute ou retire des accès à une personne." /></>;
  }
  let m;
  try { m = await getMemberAccess(s.ctx, id); } catch (e) { if (e instanceof MemberError) notFound(); throw e; }
  const base = new Set<string>(m.roleDefaults), added = new Set<string>(m.added), removed = new Set<string>(m.removed);
  const checked = new Set<string>([...[...base].filter((p) => !removed.has(p)), ...added]);
  const jobProfiles = profilesForRole(m.role);
  const [orgProfiles, known] = await Promise.all([
    listAccessProfiles(s.ctx).then((l) => l.filter((p) => p.role === m!.role)),
    hasPermission(s.ctx, "team.view") ? teamNames(s.ctx).catch(() => [] as string[]) : Promise.resolve([] as string[]),
  ]);
  return (
    <>
      <PageHeader eyebrow="Administration" title={`Accès de ${m.name}`}
        description={`Rôle : ${ROLE_LABEL[m.role]}. Pour chaque module, cochez ce que la personne peut voir, créer et modifier, valider, supprimer, exporter, et si elle voit les finances. Tout est vérifié par le serveur, pas seulement masqué. Effet dès sa prochaine page, sans reconnexion.`}
        actions={<Link href="/administration" className="text-sm text-muted hover:text-fg">← Retour aux membres</Link>} />
      {(jobProfiles.length > 0 || orgProfiles.length > 0) && (
        <Card className="mb-4">
          <CardTitle hint="Remplit la matrice d'un coup (et les services pour un profil maison) ; chaque accès reste modifiable ensuite.">Profil d&apos;accès</CardTitle>
          {m.accessProfile && <p className="mb-2 text-xs text-muted">Dernier profil appliqué : <span className="font-semibold text-fg">{m.accessProfile}</span>{m.added.length || m.removed.length ? "" : ""}</p>}
          <ActionForm action={applyProfileAction} hidden={{ id: m.id }} submit="Appliquer ce profil" className="flex flex-wrap items-end gap-3">
            <label className="text-sm" htmlFor="profile">Profil
              <select id="profile" name="profile" className="mt-1 block h-9 max-w-xl rounded-lg border border-border bg-surface px-2 text-sm">
                {orgProfiles.length > 0 && <optgroup label="Profils de votre organisation">{orgProfiles.map((p) => <option key={p.id} value={`profil:${p.id}`}>{p.name}{p.description ? ` : ${p.description}` : ""}</option>)}</optgroup>}
                {jobProfiles.length > 0 && <optgroup label="Profils métier ALTAIR">{jobProfiles.map((p) => <option key={p.code} value={p.code}>{p.label} : {p.hint}</option>)}</optgroup>}
              </select>
            </label>
          </ActionForm>
          <p className="mt-2 text-xs"><Link href="/administration/profils" className="text-accent hover:underline">Créer ou modifier les profils d&apos;accès</Link></p>
        </Card>
      )}
      {m.role !== "admin" && (
        <Card className="mb-4">
          <CardTitle hint="Limite l'équipe, le planning et les pointages aux salariés de ces services. Vérifié côté serveur, y compris pour les exports.">Services</CardTitle>
          <ActionForm action={setMemberTeamsAction} hidden={{ id: m.id }} submit="Enregistrer les services" className="space-y-3">
            <TeamChecks value={m.teams} known={known} />
          </ActionForm>
        </Card>
      )}
      <ActionForm action={setMemberPermissionsAction} hidden={{ id: m.id }} submit="Enregistrer les accès" className="space-y-4">
        <PermissionMatrix checked={checked} base={base} />
      </ActionForm>
      {(m.added.length > 0 || m.removed.length > 0) && (
        <div className="mt-4">
          <ActionForm action={resetMemberPermissionsAction} hidden={{ id: m.id }} submit="Revenir aux accès du rôle" buttonClass="inline-flex h-9 items-center justify-center rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 text-fg" confirm="Retirer tous les accès personnalisés de cette personne ?" />
        </div>
      )}
    </>
  );
}
