import { normalizePacks } from "@/lib/modules/packs";
import { grantableModuleLevelsFor, grantableRolesFor } from "@/lib/services/account/members";
import { listEstablishments } from "@/lib/services/account/structure";
import { accessGap } from "@/lib/auth/module-roles";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle } from "@/components/ui/primitives";
import { resendInviteAction, resetLinkAction, updateMemberAction } from "../../member-actions";
import { RoleScope } from "../../members";
import type { AccessContext } from "@/lib/auth/permissions";
import { small, type Member } from "./commun";

/** Rôle ou modules, restaurants, et lien d'invitation ou de mot de passe. */
export function AccessCard({
  ctx,
  m,
  ests,
  packs,
  shown,
}: {
  ctx: AccessContext;
  m: Member;
  ests: Awaited<ReturnType<typeof listEstablishments>>;
  packs: ReturnType<typeof normalizePacks>;
  /** Empreinte de l'accès affiché : une page restée ouverte ne l'écrase pas. */
  shown: string;
}) {
  const gap = accessGap(m.role, m.permissionsAdded, m.permissionsRemoved);
  return (
    <Card className="mb-4" data-member-access>
      <CardTitle hint="Ce que la personne voit, et où. Changer son rôle ou ses établissements la déconnecte.">
        Accès
      </CardTitle>
      <ActionForm action={updateMemberAction} hidden={{ id: m.id, shown }} submit="Enregistrer l'accès" large>
        <RoleScope
          prefix={`m-${m.id}`}
          ests={ests.map(({ e }) => ({ id: e.id, name: e.name }))}
          packs={packs}
          role={m.role}
          moduleRoles={m.moduleRoles ?? {}}
          all={m.all}
          selected={m.establishments.map((e) => e.id)}
          isOwner={ctx.role === "owner"}
          restricted={ctx.establishmentIds !== null}
          allowedRoles={grantableRolesFor(ctx)}
          allowedLevels={grantableModuleLevelsFor(ctx)}
        />
      </ActionForm>
      {m.moduleRoles && (gap.added.length > 0 || gap.removed.length > 0) && (
        <p className="mt-3 text-xs text-muted" data-fine-kept>
          Son réglage fin est gardé si vous changez ses restaurants, pas si vous changez ses modules.
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-3 border-t border-border pt-4">
        {m.shared ? (
          <p className="text-xs text-muted" data-shared>
            Compte partagé avec une autre organisation : la personne utilise « mot de passe oublié » sur la page de
            connexion.
          </p>
        ) : !m.lastLoginAt ? (
          <ActionForm
            action={resendInviteAction}
            uneFois
            hidden={{ id: m.id }}
            submit="Nouveau lien d'invitation"
            buttonClass={small}
          />
        ) : (
          <ActionForm
            action={resetLinkAction}
            uneFois
            hidden={{ id: m.id }}
            submit="Lien de nouveau mot de passe"
            buttonClass={small}
          />
        )}
      </div>
    </Card>
  );
}
