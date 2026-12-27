import type { Metadata } from "next";
import { pluriel } from "@/lib/format/pluriel";
import { notFound } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import { describeModuleRoles } from "@/lib/auth/module-roles";
import { viewNeededBy, visiblePermissionGroups } from "@/lib/auth/permission-catalog";
import { moduleVisible, normalizePacks, viewOf } from "@/lib/modules/packs";
import {
  accessFingerprint,
  getMemberAccess,
  grantableModuleLevelsFor,
  grantableRolesFor,
  listMembers,
} from "@/lib/services/account/members";
import { listEstablishments } from "@/lib/services/account/structure";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, Label, PageHeader } from "@/components/ui/primitives";
import { PasswordInput } from "@/components/ui/password-input";
import {
  applyJobProfileAction,
  removeMemberAction,
  resendInviteAction,
  resetLinkAction,
  resetMemberPermissionsAction,
  setMemberPermissionsAction,
  transferOwnershipAction,
  updateMemberAction,
} from "../../member-actions";
import { lieux } from "@/lib/format/lieux";
import { devicesAddedBy } from "@/lib/services/account/tablets";
import { LinkedRights } from "./linked-rights";
import { InviteBadge, RoleScope } from "../../members";
import { profilesForRole } from "@/lib/auth/job-profiles";

export const metadata: Metadata = { title: "Accès d'un membre" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const small =
  "inline-flex h-10 items-center justify-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50";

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
  const restricted = s.ctx.establishmentIds !== null;
  const fine = isOwner && m.customizable ? await getMemberAccess(s.ctx, id) : null;
  const devices = m.editable ? await devicesAddedBy(s.ctx, m.userId) : [];
  const base = new Set<string>(fine?.roleDefaults ?? []),
    added = new Set<string>(fine?.added ?? []),
    removed = new Set<string>(fine?.removed ?? []);
  const has = (p: string) => (base.has(p) && !removed.has(p)) || added.has(p);
  const view = viewOf(s.org);
  const { groups, hidden } = visiblePermissionGroups((slug) => moduleVisible(slug, view));
  // Geste → « Voir » dont il a besoin, quand les deux cases sont à l'écran.
  const items = groups.flatMap((g) => g.items);
  const links = items.flatMap((i) => {
    const view = items.find((x) => x.code === viewNeededBy(i.code));
    return view ? [{ code: i.code, label: i.label, view: view.code, viewLabel: view.label }] : [];
  });
  const diff = added.size + removed.size;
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
      </div>

      {m.editable && (
        <Card className="mb-4" data-member-access>
          <CardTitle hint="Ce que la personne voit, et où. Changer son rôle ou ses établissements la déconnecte.">
            Accès
          </CardTitle>
          <ActionForm action={updateMemberAction} hidden={{ id: m.id, shown }} submit="Enregistrer l'accès">
            <RoleScope
              prefix={`m-${m.id}`}
              ests={ests.map(({ e }) => ({ id: e.id, name: e.name }))}
              packs={normalizePacks(s.org.modulePacks)}
              role={m.role}
              moduleRoles={m.moduleRoles ?? {}}
              all={m.all}
              selected={m.establishments.map((e) => e.id)}
              isOwner={isOwner}
              restricted={restricted}
              allowedRoles={grantableRolesFor(s.ctx)}
              allowedLevels={grantableModuleLevelsFor(s.ctx)}
            />
          </ActionForm>
          <div className="mt-4 flex flex-wrap gap-3 border-t border-border pt-4">
            {m.shared ? (
              <p className="text-xs text-muted" data-shared>
                Compte partagé avec une autre organisation : la personne utilise « mot de passe oublié » sur la page de
                connexion.
              </p>
            ) : !m.lastLoginAt ? (
              <ActionForm
                action={resendInviteAction}
                hidden={{ id: m.id }}
                submit="Nouveau lien d'invitation"
                buttonClass={small}
              />
            ) : (
              <ActionForm
                action={resetLinkAction}
                hidden={{ id: m.id }}
                submit="Lien de nouveau mot de passe"
                buttonClass={small}
              />
            )}
          </div>
        </Card>
      )}

      {fine && (
        <details
          className="group mb-4 rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs sm:p-5"
          data-fine-access
          open={diff > 0}
        >
          <summary
            className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden"
            data-custom-access
          >
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <span className="text-body font-semibold text-fg">Réglage fin</span>
              {diff > 0 ? (
                <Badge tone="warning" className="max-sm:whitespace-normal">
                  {diff === 1 ? "1 différence avec le rôle" : `${diff} différences avec le rôle`}
                </Badge>
              ) : (
                <Badge tone="neutral">identique au rôle</Badge>
              )}
              <span className="w-full text-meta text-muted">
                Droit par droit, pris en compte dès sa prochaine page.
              </span>
            </span>
            <ChevronDown
              aria-hidden
              className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="mt-4 space-y-4">
            {profilesForRole(fine.role).length > 0 && (
              <ActionForm
                action={applyJobProfileAction}
                hidden={{ id: m.id }}
                submit="Appliquer ce profil"
                className="flex flex-wrap items-end gap-3"
                buttonClass={small}
              >
                <label className="min-w-0 max-w-full text-sm" htmlFor="profile">
                  Profil métier (remplit les cases d&apos;un coup)
                  <select
                    id="profile"
                    name="profile"
                    className="mt-1 block h-10 w-full max-w-full rounded-btn border border-border bg-surface px-2 text-sm"
                  >
                    {profilesForRole(fine.role).map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.label} : {p.hint}
                      </option>
                    ))}
                  </select>
                </label>
              </ActionForm>
            )}
            <ActionForm
              action={setMemberPermissionsAction}
              hidden={{ id: m.id, role: m.role, shown }}
              submit="Enregistrer les accès"
              className="space-y-4"
            >
              {hidden.filter(has).map((p) => (
                <input key={p} type="hidden" name="permissions" value={p} />
              ))}
              <LinkedRights links={links}>
                {groups.map((g) => (
                  // Un groupe replié par module (C07-143) : seuls ceux qui diffèrent du rôle s'ouvrent. Une case repliée est envoyée aussi.
                  <details
                    key={g.module}
                    className="group/droits self-start rounded-xl border border-border bg-surface-2/60 px-4"
                    open={g.items.some((i) => added.has(i.code) || removed.has(i.code))}
                    data-rights-group
                  >
                    <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 text-body font-semibold text-fg [&::-webkit-details-marker]:hidden">
                      <span className="min-w-0 flex-1">{g.module}</span>
                      <span className="text-meta font-normal text-muted">{pluriel(g.items.length, "droit")}</span>
                      <ChevronDown
                        aria-hidden
                        className="h-4 w-4 shrink-0 text-muted transition-transform group-open/droits:rotate-180"
                      />
                    </summary>
                    <ul className="space-y-2.5 pb-4 text-sm">
                      {g.items.map((i) => (
                        <li key={i.code}>
                          <label className="flex flex-wrap items-start gap-2" data-permission={i.code}>
                            <input
                              type="checkbox"
                              name="permissions"
                              value={i.code}
                              defaultChecked={has(i.code)}
                              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                            />
                            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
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
                  </details>
                ))}
              </LinkedRights>
            </ActionForm>
            {diff > 0 && (
              <ActionForm
                action={resetMemberPermissionsAction}
                hidden={{ id: m.id }}
                submit="Revenir aux accès du rôle"
                buttonClass={small}
                confirm="Revenir aux accès du rôle ? Les accès ajoutés ou retirés un par un pour cette personne sont effacés. Il faudra les cocher à nouveau pour les remettre."
              />
            )}
          </div>
        </details>
      )}

      {(m.editable || (isOwner && m.customizable && !!m.lastLoginAt && !m.hidden)) && (
        <Card className="border-danger/25" data-member-danger>
          <CardTitle hint="Un mot de passe ou une confirmation est demandé avant.">Transférer ou supprimer</CardTitle>
          <div className="flex flex-wrap gap-3">
            {/* UX-002 (v0.413) : transférer la direction en un clic à un membre déjà connecté ; mot de passe redemandé (C18-048). */}
            {isOwner && m.customizable && !!m.lastLoginAt && !m.hidden && (
              <details className="group w-full sm:w-auto sm:open:w-full" data-transfer>
                <summary className={`${small} w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
                  Lui transférer la direction
                </summary>
                <ActionForm
                  action={transferOwnershipAction}
                  hidden={{ id: m.id }}
                  submit="Transférer"
                  pending="Transfert…"
                  className="mt-3 max-w-sm space-y-3"
                  buttonClass={small}
                  confirm={`${m.name} devient propriétaire du compte ; vous restez administrateur. Vous serez déconnecté. Continuer ?`}
                >
                  <div>
                    <Label htmlFor="transfer-password" required>
                      Votre mot de passe
                    </Label>
                    <PasswordInput id="transfer-password" name="password" autoComplete="current-password" required />
                  </div>
                </ActionForm>
              </details>
            )}
            {m.editable && (
              <ActionForm
                action={removeMemberAction}
                hidden={{ id: m.id, from: "fiche" }}
                submit="Supprimer le membre"
                pending="Suppression…"
                className="space-y-0"
                buttonClass="inline-flex h-10 items-center rounded-btn border border-danger/25 bg-surface px-4 text-sm font-semibold text-danger shadow-xs hover:bg-danger/8"
                confirm={`Supprimer ${m.name} des membres ? La personne ne pourra plus se connecter à ce compte. Son historique (journal, documents) est conservé.`}
              >
                {devices.length > 0 && (
                  <div className="mb-3 max-w-xl space-y-2 text-sm" data-member-devices>
                    <p className="text-warning">
                      {devices.length > 1 ? "Ces appareils s'arrêteront" : "Cet appareil s'arrêtera"} avec son accès :{" "}
                      {devices.map((d) => d.name).join(", ")}.
                    </p>
                    {devices.some((d) => d.mayKeep) && (
                      <label className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          name="keepDevices"
                          className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                        />
                        <span>
                          Les garder en service, à mon nom. À éviter pour un appareil que la personne emporte.
                        </span>
                      </label>
                    )}
                  </div>
                )}
              </ActionForm>
            )}
          </div>
        </Card>
      )}
    </>
  );
}
