import { deNom } from "@/lib/format/lieu";
import { EmailInput } from "@/components/ui/email-input";
import "./roles.css";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { waitingFirst } from "@/lib/auth/members-order";
import { effectivePermissions, ROLE_LABEL, ROLE_PERMISSIONS, type Role } from "@/lib/auth/permissions";
import { GRANTABLE_ROLES } from "@/lib/services/account/members-commun";
import { sensitiveAdded } from "@/lib/auth/permission-catalog";
import {
  accessGap,
  MODULE_ROLES,
  MODULE_ROLE_LEVELS,
  MODULE_ROLE_LEVEL_LABEL,
  MODULE_ACCESS_LABEL,
  describeModuleRoles,
  moduleAccessOf,
  sansModuleAffiche,
  type ModuleRoles,
} from "@/lib/auth/module-roles";
import type { PackCode } from "@/lib/modules/packs";
import { cn } from "@/components/ui/cn";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Input, Label, Select } from "@/components/ui/primitives";
import { ChevronRight, Plus, ShieldCheck } from "lucide-react";
import { LongList } from "@/components/ui/long-list";
import { SETTINGS_TONE, SettingsSummary, settingsOpenClass } from "@/components/ui/settings-list";
import { initiales } from "@/lib/format/initiales";
import { lieux } from "@/lib/format/lieux";
import { EstablishmentScope } from "./establishment-scope";
import { inviteMemberAction } from "./member-actions";

export type Est = { id: string; name: string };
export type Member = {
  id: string;
  name: string;
  email: string;
  role: Role;
  all: boolean;
  establishments: Est[];
  lastLoginAt: Date | null;
  inviteUntil: Date | null;
  self: boolean;
  editable: boolean;
  customizable: boolean;
  permissionsAdded: string[];
  permissionsRemoved: string[];
  mfa: boolean;
  shared: boolean;
  hidden: boolean;
  moduleRoles: ModuleRoles | null;
  viaGroup: boolean;
  ficheAilleurs: string | null;
};

/** Écart avec le rôle, ou avec les modules choisis, et droits sensibles ajoutés (C12-271 : aussi pour les accès par module). */
function FineBadges({ member: m }: { member: Member }) {
  const { added, removed } = accessGap(m.role, m.permissionsAdded, m.permissionsRemoved);
  return (
    <>
      {(added.length > 0 || removed.length > 0) && (
        <Badge tone="warning">
          réglage fin{added.length ? ` +${added.length}` : ""}
          {removed.length ? ` −${removed.length}` : ""}
        </Badge>
      )}
      {sensitiveAdded(added).map((l) => (
        <Badge key={l} tone="danger" className="whitespace-normal!" data-sensitive-added>
          + {l}
        </Badge>
      ))}
    </>
  );
}

const jour = (d: Date) =>
  d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "2-digit" });
const fr = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });

/** Accès qui ne couvre pas le restaurant de la fiche salarié (C07-295). */
export function FicheBadge({ lieu }: { lieu: string | null }) {
  if (!lieu) return null;
  return (
    <Badge tone="warning" className="max-sm:whitespace-normal" data-fiche-ailleurs>
      fiche salarié : {lieu}, hors de cet accès
    </Badge>
  );
}

/** Personne jamais connectée : invitation en cours avec sa date de fin, ou expirée et à renvoyer (C07-064). */
export function InviteBadge({ until, shared }: { until: Date | null; shared: boolean }) {
  // Compte partagé avec une autre organisation : aucun lien ne part d'ici.
  if (!until || shared) return <Badge tone="neutral">jamais connecté</Badge>;
  return until > new Date() ? (
    <Badge tone="warning" className="max-sm:whitespace-normal">
      invitation valable jusqu&apos;au {fr(until)}
    </Badge>
  ) : (
    <Badge tone="danger">invitation expirée, à renvoyer</Badge>
  );
}

const DOT: Record<string, string> = {
  success: "bg-success",
  info: "bg-info",
  warning: "bg-warning",
  danger: "bg-danger",
};

/**
 * Rôles par module (v0.251) : une ligne par module du compte, « Aucun », « Lecture seule » ou « Lecture et modification ».
 * Un rôle complet (directeur, comptable…) reste possible dans le volet replié ; il remplace alors les rôles par module.
 */
function ModuleRolesField({
  prefix,
  packs,
  roles,
  role,
  isOwner,
  allowedRoles,
  allowedLevels,
}: {
  prefix: string;
  packs: readonly PackCode[];
  roles: ModuleRoles;
  role: Role | null;
  isOwner: boolean;
  allowedRoles?: readonly Role[];
  allowedLevels?: Record<string, readonly string[]>;
}) {
  const defs = MODULE_ROLES.filter((d) => packs.includes(d.code));
  // Un module masqué n'a pas de carte : son niveau repart tel quel, sinon l'enregistrement le retirait sans le dire (C07-186).
  const masques = MODULE_ROLES.filter((d) => !packs.includes(d.code) && roles[d.code]);
  // Audit rôles RO-01 (21/12) : seuls les rôles qui ne dépassent pas les droits de l'appelant sont proposés (le serveur refuse les autres).
  const full = allowedRoles ?? GRANTABLE_ROLES.filter((r) => r !== "admin" || isOwner);
  const choix = (
    <div className="max-w-sm">
      <Label htmlFor={`${prefix}-role`}>Rôle complet</Label>
      <Select id={`${prefix}-role`} name="role" defaultValue={role ?? ""}>
        <option value="">Aucun : rôles par module</option>
        {full.map((r) => (
          <option key={r} value={r}>
            {ROLE_LABEL[r]}
          </option>
        ))}
      </Select>
      <p className="mt-1 text-xs text-muted">Un rôle complet remplace les rôles par module.</p>
    </div>
  );
  return (
    <div className="space-y-3" data-module-roles data-role-scope>
      {/* Une personne qui a déjà un rôle complet : le choix est en tête, le résumé dessous dit ce qu'il donne (tour 33). */}
      {role !== null && choix}
      {/* Audit rôles RO-03 (21/12) : avec un rôle complet, on montre ce qu'il donne module par module (les cartes « Aucun »
          faisaient croire à un accès nul) ; les cartes reviennent quand on choisit « Aucun : rôles par module ». CSS : globals.css. */}
      {full.map((r) => (
        <div
          key={r}
          data-role-summary-for={r}
          className="rounded-lg border border-accent/30 bg-accent/5 p-3 text-xs text-fg"
        >
          <p>
            Rôle complet : <strong>{ROLE_LABEL[r]}</strong>. Ce qu&apos;il donne, module par module :
          </p>
          <ul className="mt-2 grid gap-1.5 sm:grid-cols-2" data-role-modules>
            {moduleAccessOf(new Set(ROLE_PERMISSIONS[r]), packs).map((m) => (
              <li
                key={m.code}
                className="grid grid-cols-[auto_6.5rem_minmax(0,1fr)] items-baseline gap-x-2"
                data-role-module={m.code}
              >
                <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[m.tone]}`} />
                <span className="font-semibold">{m.label}</span>
                <span className={m.level === "aucun" ? "text-muted" : ""}>{MODULE_ACCESS_LABEL[m.level]}</span>
              </li>
            ))}
          </ul>
          {sansModuleAffiche(new Set(ROLE_PERMISSIONS[r]), packs) && (
            <p className="mt-2 font-semibold text-warning" data-role-sans-module>
              Ce rôle n&apos;ouvre aucun de vos modules affichés : la personne ne verrait presque rien.
            </p>
          )}
          <p className="mt-2 text-muted">
            Pour choisir module par module, choisissez « Aucun : rôles par module » dans Rôle complet.
          </p>
        </div>
      ))}
      <fieldset data-module-cards>
        <legend className="text-meta font-medium text-fg">Rôles (un ou plusieurs)</legend>
        <p className="mb-2 text-xs text-muted">
          La personne ne voit que ses modules. « Aucun » : le module n&apos;apparaît pas pour elle.
        </p>
        {/* Audit Réglages RG-03 (16/12/2026) : une carte par module et 3 gros choix, lisibles sur téléphone (avant : tableau plus large que l'écran). */}
        <div className="grid gap-2 lg:grid-cols-2">
          {defs.map((d) => (
            <div
              key={d.code}
              role="radiogroup"
              aria-label={d.label}
              className="rounded-xl border border-border bg-surface p-3"
              data-module-role={d.code}
            >
              <p className="flex items-center gap-2 font-semibold text-fg">
                <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[d.tone]}`} />
                {d.label}
              </p>
              <p className="mb-2 ml-[18px] text-xs text-muted">{d.hint}</p>
              <div className="flex gap-1.5">
                {MODULE_ROLE_LEVELS.map((l) => {
                  // Audit rôles RO-01 : un niveau qui dépasse les droits de l'appelant est grisé (le serveur le refuserait).
                  const off =
                    l !== "aucun" &&
                    !!allowedLevels &&
                    !(allowedLevels[d.code] ?? []).includes(l) &&
                    (roles[d.code] ?? "aucun") !== l;
                  return (
                    <label
                      key={l}
                      htmlFor={`${prefix}-${d.code}-${l}`}
                      title={off ? "Vous n'avez pas vous-même ces droits" : undefined}
                      className="flex min-h-11 flex-auto cursor-pointer has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-40 items-center justify-center rounded-btn border border-border bg-surface-2/60 px-1 py-1.5 text-center text-xs font-semibold leading-tight text-fg has-[:checked]:border-accent has-[:checked]:bg-accent has-[:checked]:text-white has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent"
                    >
                      <input
                        type="radio"
                        name={`mr_${d.code}`}
                        value={l}
                        defaultChecked={(roles[d.code] ?? "aucun") === l}
                        id={`${prefix}-${d.code}-${l}`}
                        disabled={off}
                        className="sr-only"
                      />
                      {MODULE_ROLE_LEVEL_LABEL[l]}
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        {masques.map((d) => (
          <p key={d.code} className="mt-2 text-xs text-muted" data-module-masque={d.code}>
            <input type="hidden" name={`mr_${d.code}`} value={roles[d.code]} />
            {d.label} est masqué pour tout le compte : l&apos;accès de cette personne à ce module est gardé.
          </p>
        ))}
      </fieldset>
      {role === null && (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs font-medium text-muted hover:text-fg">
            Ou donner un rôle complet (directeur, administrateur, comptable…)
          </summary>
          <div className="mt-2">{choix}</div>
        </details>
      )}
    </div>
  );
}

/** `restricted` : l'administrateur n'a lui-même accès qu'à certains établissements, il ne peut donc pas donner « tous ». */
export function RoleScope({
  prefix,
  ests,
  packs,
  role = null,
  moduleRoles = {},
  all = true,
  selected = [],
  isOwner,
  restricted,
  allowedRoles,
  allowedLevels,
}: {
  prefix: string;
  ests: Est[];
  packs: readonly PackCode[];
  role?: Role | null;
  moduleRoles?: ModuleRoles;
  all?: boolean;
  selected?: string[];
  isOwner: boolean;
  restricted: boolean;
  allowedRoles?: readonly Role[];
  allowedLevels?: Record<string, readonly string[]>;
}) {
  return (
    <>
      <ModuleRolesField
        prefix={prefix}
        packs={packs}
        roles={moduleRoles}
        role={role === "module" ? null : role}
        isOwner={isOwner}
        allowedRoles={allowedRoles}
        allowedLevels={allowedLevels}
      />
      <EstablishmentScope ests={ests} all={all} selected={selected} restricted={restricted} />
    </>
  );
}

/**
 * Liste des membres (audit Réglages RG-12, lot 2, 17/12/2026) : une ligne par personne et un seul bouton « Gérer l'accès »,
 * qui ouvre sa fiche (rôles, établissements, réglage fin, suppression). L'invitation est derrière « + Inviter un membre ».
 */
export function MembersCard({
  members,
  ests,
  packs,
  team = true,
  isOwner,
  restricted,
  assistance = false,
  allowedRoles,
  allowedLevels,
}: {
  members: Member[];
  ests: Est[];
  packs: readonly PackCode[];
  /** Cette personne ouvre-t-elle l'équipe ? Sinon le lien vers les fiches menait à « Accès refusé » (C07-243). */
  team?: boolean;
  isOwner: boolean;
  restricted: boolean;
  /** Assistance ALTAIR : inviter est réservé au restaurant (C07-192). */
  assistance?: boolean;
  allowedRoles?: readonly Role[];
  allowedLevels?: Record<string, readonly string[]>;
}) {
  return (
    <LongList
      placeholder="Chercher un membre"
      empty="Aucun membre ne correspond."
      itemClassName="px-4 py-3"
      filterClassName="border-b border-border p-3"
      // C07-007 : l'invitation en tête (avant : sous toute la liste) ; ouverte, elle prend toute la largeur.
      lead={
        assistance ? (
          <p className="py-2 text-sm text-muted" data-assistance-blocked>
            Inviter ou changer un accès : réservé au restaurant pendant une assistance.
          </p>
        ) : (
          <details className="max-sm:w-full open:w-full" data-invite>
            <summary
              className="inline-flex h-10 cursor-pointer list-none items-center gap-2 rounded-btn bg-accent px-4 text-sm font-semibold text-white [&::-webkit-details-marker]:hidden"
              data-invite-open
            >
              <Plus aria-hidden className="h-4 w-4" />
              Inviter un membre
            </summary>
            <div className="mt-4">
              <ActionForm action={inviteMemberAction} uneFois reset submit="Inviter" pending="Invitation…">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="inv-name" required>
                      Nom
                    </Label>
                    <Input id="inv-name" name="name" required autoComplete="off" />
                  </div>
                  <div>
                    <Label htmlFor="inv-email" required>
                      E-mail
                    </Label>
                    <EmailInput id="inv-email" name="email" required autoComplete="off" />
                  </div>
                </div>
                <RoleScope
                  prefix="inv"
                  ests={ests}
                  packs={packs}
                  isOwner={isOwner}
                  restricted={restricted}
                  allowedRoles={allowedRoles}
                  allowedLevels={allowedLevels}
                />
                {/* RG-17 : un salarié a son accès depuis sa fiche Équipe (planning, bulletins, absences). */}
                {team && packs.includes("rh") && (
                  <p className="text-xs text-muted">
                    Pour un salarié, ouvrez plutôt son accès depuis sa fiche :{" "}
                    <LienIci href="/equipe" className="font-semibold text-accent underline" data-team-link>
                      Ouvrir l&apos;Équipe
                    </LienIci>
                    .
                  </p>
                )}
              </ActionForm>
            </div>
          </details>
        )
      }
      rows={waitingFirst(members).map((m) => ({
        id: m.id,
        member: m.email,
        search: `${m.name} ${m.email} ${ROLE_LABEL[m.role]} ${m.establishments.map((e) => e.name).join(" ")}`,
        node: (
          <div className="relative flex items-center gap-3 sm:gap-4">
            <span
              aria-hidden
              className={cn(
                "grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold",
                SETTINGS_TONE[m.role === "owner" ? "pilotage" : "reglages"],
              )}
            >
              {initiales(m.name)}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                <span className="text-body font-semibold text-fg max-sm:w-full">{m.name}</span>
                {m.moduleRoles ? (
                  describeModuleRoles(m.moduleRoles).map((r) => (
                    <Badge key={r.code} tone={r.tone} className="max-sm:whitespace-normal">
                      {r.label}
                    </Badge>
                  ))
                ) : (
                  <Badge tone={m.role === "owner" ? "accent" : "neutral"}>{ROLE_LABEL[m.role]}</Badge>
                )}
                {m.self && <span className="text-xs text-muted">(vous)</span>}
                <FineBadges member={m} />
                {sansModuleAffiche(
                  effectivePermissions(m.role, m.permissionsAdded ?? [], m.permissionsRemoved ?? []),
                  packs,
                ) && (
                  <Badge tone="warning" className="max-sm:whitespace-normal">
                    n&apos;ouvre aucun module affiché
                  </Badge>
                )}
                <FicheBadge lieu={m.ficheAilleurs} />
                {m.viaGroup && (
                  <Badge tone="info" data-via-group>
                    gérant du groupe, réglé par l&apos;équipe ALTAIR
                  </Badge>
                )}
                {m.lastLoginAt && <span className="text-xs text-muted sm:hidden">vu le {jour(m.lastLoginAt)}</span>}
                {m.hidden && <Badge tone="neutral">compte d&apos;une autre organisation</Badge>}
                {!m.hidden && !m.lastLoginAt && <InviteBadge until={m.inviteUntil} shared={m.shared} />}
              </div>
              {/* Au téléphone : l'adresse sur une ligne, l'accès dessous ; la dernière venue est à côté du rôle (C07-145). */}
              <p className="mt-1 text-meta leading-snug text-muted" data-member-line>
                <span className="max-sm:block max-sm:truncate">{m.email}</span>
                <span className="max-sm:hidden"> · </span>
                {m.all
                  ? "Tous les établissements"
                  : lieux(m.establishments.map((e) => e.name)) || "Aucun établissement"}
                {m.lastLoginAt && <span className="block max-sm:hidden">Dernière connexion : {fr(m.lastLoginAt)}</span>}
              </p>
            </div>
            {(m.customizable || m.editable) && (
              <Link
                href={`/administration/membres/${m.id}`}
                className="flex h-11 w-11 shrink-0 items-center justify-end no-underline pointer-coarse:min-h-11 max-sm:text-muted max-sm:after:absolute max-sm:after:inset-0 sm:inline-flex sm:h-10 sm:w-auto sm:rounded-btn sm:border sm:border-border sm:bg-surface sm:px-4 sm:text-sm sm:font-semibold sm:text-fg sm:shadow-xs sm:hover:border-border-strong sm:hover:bg-surface-2"
                data-manage-access
              >
                {/* Au téléphone, toute la ligne s'ouvre : la flèche remplace le bouton, le texte prend la largeur. */}
                <span className="max-sm:sr-only">Gérer l&apos;accès</span>
                <span className="sr-only"> {deNom(m.name)}</span>
                <ChevronRight aria-hidden className="h-4 w-4 sm:hidden" />
              </Link>
            )}
          </div>
        ),
      }))}
    />
  );
}

/**
 * Rangs des rôles (audit rôles RO-10, 21/12/2026) : un tableau replié qui dit, pour chaque rôle complet, ce qu'il ouvre
 * dans chaque module du compte, et s'il gère les membres ou les restaurants. Calculé depuis les droits réels du rôle.
 */
export function RolesComparison({ packs }: { packs: readonly PackCode[] }) {
  const roles: Role[] = ["owner", ...GRANTABLE_ROLES];
  const cols = MODULE_ROLES.filter((d) => packs.includes(d.code));
  const short: Record<string, string> = {
    aucun: "—",
    en_partie: "En partie",
    lecture: "Lecture",
    modification_partielle: "Modif. en partie",
    modification: "Modification",
  };
  return (
    <details
      className="group overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface"
      data-roles-compare
    >
      <SettingsSummary
        icon={ShieldCheck}
        label="Comparer les rôles"
        hint="Ce que chaque rôle ouvre, module par module"
      />
      <div className={settingsOpenClass}>
        <p className="text-xs text-muted">
          Du plus large au plus étroit. « Modif. en partie » : le rôle modifie une partie du module seulement (par
          exemple le Responsable gère l&apos;équipe sans voir les données sensibles).
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-136 text-left text-xs">
            <thead>
              <tr className="border-b border-border text-muted">
                <th className="py-2 pr-3 font-medium">Rôle</th>
                {cols.map((c) => (
                  <th key={c.code} className="py-2 pr-3 font-medium">
                    {c.label}
                  </th>
                ))}
                <th className="py-2 pr-3 font-medium">Membres</th>
                <th className="py-2 font-medium">Restaurants</th>
              </tr>
            </thead>
            <tbody>
              {roles.map((r) => {
                const perms = new Set<string>(ROLE_PERMISSIONS[r]);
                return (
                  <tr key={r} className="border-b border-border last:border-0" data-role-row={r}>
                    <th scope="row" className="py-2 pr-3 font-semibold text-fg">
                      {ROLE_LABEL[r]}
                    </th>
                    {moduleAccessOf(perms, packs).map((m) => (
                      <td key={m.code} className={`py-2 pr-3 ${m.level === "aucun" ? "text-muted" : "text-fg"}`}>
                        {short[m.level]}
                      </td>
                    ))}
                    <td className="py-2 pr-3">{perms.has("members.manage") ? "Gère" : "—"}</td>
                    <td className="py-2">
                      {perms.has("structure.manage") ? "Modifie" : perms.has("structure.view") ? "Voit" : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </details>
  );
}
