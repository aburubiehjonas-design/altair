import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { grantableModuleLevelsFor, grantableRolesFor, listMembers } from "@/lib/services/account/members";
import { listEstablishments } from "@/lib/services/account/structure";
import { normalizePacks } from "@/lib/modules/packs";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { Bell, Users } from "lucide-react";
import { SettingsGroup, SettingsLink, SettingsPage } from "@/components/ui/settings-list";
import { pluriel } from "@/lib/format/pluriel";
import { MembersCard, RolesComparison } from "../members";

export const metadata: Metadata = { title: "Équipe et accès" };

/** Équipe et accès (audit Réglages RG-10 et RG-12, lot 2, 17/12/2026) : les membres ont leur page, sortie d'Administration. */
export default async function MembersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("members.manage");
  const removed = (await searchParams).supprime === "1";
  const [members, ests] = await Promise.all([listMembers(s.ctx), listEstablishments(s.ctx)]);
  return (
    <SettingsPage>
      <PageHeader
        title="Équipe et accès"
        description="Qui accède à quoi. Changer un rôle ou un établissement déconnecte la personne."
      />
      {removed && <Alert tone="success" title="Membre supprimé." />}
      <SettingsGroup title={pluriel(members.length, "membre")} icon={Users} tone="reglages" data-members>
        <MembersCard
          members={members}
          packs={normalizePacks(s.org.modulePacks)}
          team={hasPermission(s.ctx, "team.view")}
          ests={ests.map(({ e }) => ({ id: e.id, name: e.name }))}
          isOwner={s.ctx.role === "owner"}
          restricted={s.ctx.establishmentIds !== null}
          assistance={!!s.assistance}
          allowedRoles={grantableRolesFor(s.ctx)}
          allowedLevels={grantableModuleLevelsFor(s.ctx)}
        />
      </SettingsGroup>
      <SettingsGroup title="Alertes" icon={Bell} tone="reglages">
        <SettingsLink
          href="/administration/membres/alertes"
          label="Qui est prévenu"
          hint="Sujet par sujet, téléphone ou e-mail."
        />
      </SettingsGroup>
      <RolesComparison packs={normalizePacks(s.org.modulePacks)} />
    </SettingsPage>
  );
}
