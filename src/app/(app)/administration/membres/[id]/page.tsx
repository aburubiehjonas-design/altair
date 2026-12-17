import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import { visiblePermissionGroups } from "@/lib/auth/permission-catalog";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { MemberError, getMemberAccess } from "@/lib/services/account/members";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { applyJobProfileAction, resetMemberPermissionsAction, setMemberPermissionsAction } from "../../member-actions";
import { profilesForRole } from "@/lib/auth/job-profiles";

export const metadata: Metadata = { title: "Accès d'un membre" };

export default async function MemberAccessPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("members.manage");
  const { id } = await params;
  if (s.ctx.role !== "owner") {
    return (
      <>
        <PageHeader eyebrow="Administration" title="Accès personnalisés" />
        <Alert tone="warning" title="Seul le propriétaire ajoute ou retire des accès à une personne." />
      </>
    );
  }
  let m;
  try {
    m = await getMemberAccess(s.ctx, id);
  } catch (e) {
    if (e instanceof MemberError) notFound();
    throw e;
  }
  const base = new Set<string>(m.roleDefaults),
    added = new Set<string>(m.added),
    removed = new Set<string>(m.removed);
  const has = (p: string) => (base.has(p) && !removed.has(p)) || added.has(p);
  // RG-06 (audit Réglages, 16/12/2026) : seulement les droits des modules ouverts ; les autres, déjà accordés, sont gardés tels quels.
  const view = viewOf(s.org);
  const { groups, hidden } = visiblePermissionGroups((slug) => moduleVisible(slug, view));
  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title={`Accès de ${m.name}`}
        description={`Rôle : ${ROLE_LABEL[m.role]}. Cochez ou décochez chaque accès : ce qui diffère du rôle est signalé. Les changements s'appliquent dès sa prochaine page, sans reconnexion.`}
        actions={
          <Link href="/administration" className="text-sm text-muted hover:text-fg">
            ← Retour aux membres
          </Link>
        }
      />
      {profilesForRole(m.role).length > 0 && (
        <Card className="mb-4">
          <CardTitle hint="Remplit les cases ci-dessous d'un coup ; chaque accès reste modifiable ensuite.">
            Profil métier
          </CardTitle>
          <ActionForm
            action={applyJobProfileAction}
            hidden={{ id: m.id }}
            submit="Appliquer ce profil"
            className="flex flex-wrap items-end gap-3"
          >
            <label className="text-sm" htmlFor="profile">
              Métier
              <select
                id="profile"
                name="profile"
                className="mt-1 block h-9 rounded-lg border border-border bg-surface px-2 text-sm"
              >
                {profilesForRole(m.role).map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.label} : {p.hint}
                  </option>
                ))}
              </select>
            </label>
          </ActionForm>
        </Card>
      )}
      <ActionForm
        action={setMemberPermissionsAction}
        hidden={{ id: m.id }}
        submit="Enregistrer les accès"
        className="space-y-4"
      >
        {hidden.filter(has).map((p) => (
          <input key={p} type="hidden" name="permissions" value={p} />
        ))}
        <div className="grid gap-4 lg:grid-cols-2">
          {groups.map((g) => (
            <Card key={g.module}>
              <CardTitle>{g.module}</CardTitle>
              <ul className="space-y-2.5 text-sm">
                {g.items.map((i) => (
                  <li key={i.code}>
                    <label className="flex items-start gap-2" data-permission={i.code}>
                      <input
                        type="checkbox"
                        name="permissions"
                        value={i.code}
                        defaultChecked={has(i.code)}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                      <span className="flex-1">
                        {i.label}
                        {i.sensitive && <span className="ml-1 text-xs text-warning">sensible</span>}
                      </span>
                      {added.has(i.code) ? (
                        <Badge tone="success">ajouté</Badge>
                      ) : removed.has(i.code) ? (
                        <Badge tone="warning">retiré</Badge>
                      ) : base.has(i.code) ? (
                        <span className="text-xs text-muted">rôle</span>
                      ) : null}
                    </label>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      </ActionForm>
      {(m.added.length > 0 || m.removed.length > 0) && (
        <div className="mt-4">
          <ActionForm
            action={resetMemberPermissionsAction}
            hidden={{ id: m.id }}
            submit="Revenir aux accès du rôle"
            buttonClass="inline-flex h-9 items-center justify-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 text-fg"
            confirm="Retirer tous les accès personnalisés de cette personne ?"
          />
        </div>
      )}
    </>
  );
}
