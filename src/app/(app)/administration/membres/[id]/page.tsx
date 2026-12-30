import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import { describeModuleRoles } from "@/lib/auth/module-roles";
import { normalizePacks, viewOf } from "@/lib/modules/packs";
import { accessFingerprint } from "@/lib/services/account/members-commun";
import { getMemberAccess } from "@/lib/services/account/members-droits";
import { listMembers } from "@/lib/services/account/members";
import { listEstablishments } from "@/lib/services/account/structure";
import { Badge, PageHeader } from "@/components/ui/primitives";
import { lieux } from "@/lib/format/lieux";
import { devicesAddedBy } from "@/lib/services/account/tablets";
import { ReserveAuRestaurant } from "@/components/admin/reserve-au-restaurant";
import { FicheBadge, InviteBadge } from "../../members";
import { AccessCard } from "./access-card";
import { DangerCard } from "./danger-card";
import { FineAccess } from "./fine-access";

export const metadata: Metadata = { title: "Accès d'un membre" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Un seul écran d'accès par personne (audit Réglages RG-12, lot 2, 17/12/2026) : rôles par module et établissements en
 * haut ; « Réglage fin » replié dessous (propriétaire seulement, droits des modules ouverts, nombre de différences) ;
 * transfert de direction et suppression dans une zone à part, en bas.
 */
export default async function MemberAccessPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("members.manage");
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const [members, ests] = await Promise.all([listMembers(s.ctx), listEstablishments(s.ctx)]);
  const m = members.find((x) => x.id === id);
  if (!m || (!m.editable && !m.customizable)) notFound();
  const isOwner = s.ctx.role === "owner";
  const fine = isOwner && m.customizable ? await getMemberAccess(s.ctx, id) : null;
  const devices = m.editable ? await devicesAddedBy(s.ctx, m.userId) : [];
  const shown = accessFingerprint({
    role: m.role,
    all: m.all,
    establishmentIds: m.establishments.map((e) => e.id),
    added: m.permissionsAdded,
    removed: m.permissionsRemoved,
  });
  const roles = m.moduleRoles ? describeModuleRoles(m.moduleRoles) : null;
  return (
    <>
      <PageHeader
        eyebrow="Équipe et accès"
        title={m.name}
        meta={`${m.email} · ${m.all ? "Tous les établissements" : lieux(m.establishments.map((e) => e.name)) || "Aucun établissement"}`}
      />
      <div className="mb-4 flex flex-wrap gap-1.5" data-member-summary>
        {roles ? (
          roles.map((r) => (
            <Badge key={r.code} tone={r.tone}>
              {r.label}
            </Badge>
          ))
        ) : (
          <Badge tone={m.role === "owner" ? "accent" : "neutral"}>{ROLE_LABEL[m.role]}</Badge>
        )}
        {!m.hidden && !m.lastLoginAt && <InviteBadge until={m.inviteUntil} shared={m.shared} />}
        <FicheBadge lieu={m.ficheAilleurs} />
      </div>

      <ReserveAuRestaurant assistance={!!s.assistance}>
        {m.editable && (
          <AccessCard ctx={s.ctx} m={m} ests={ests} packs={normalizePacks(s.org.modulePacks)} shown={shown} />
        )}

        {fine && <FineAccess m={m} fine={fine} view={viewOf(s.org)} shown={shown} />}

        {(m.editable || (isOwner && m.customizable && !!m.lastLoginAt && !m.hidden)) && (
          <DangerCard m={m} isOwner={isOwner} devices={devices} />
        )}
      </ReserveAuRestaurant>
    </>
  );
}
