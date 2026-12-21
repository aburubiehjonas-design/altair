import Link from "next/link";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { GRANTABLE_ROLES } from "@/lib/services/account/members";
import {
  MODULE_ROLES,
  MODULE_ROLE_LEVELS,
  MODULE_ROLE_LEVEL_LABEL,
  describeModuleRoles,
  type ModuleRoles,
} from "@/lib/auth/module-roles";
import type { PackCode } from "@/lib/modules/packs";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Input, Label, Select } from "@/components/ui/primitives";
import { Plus } from "lucide-react";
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
  pendingInviteUntil: Date | null;
  self: boolean;
  editable: boolean;
  customizable: boolean;
  permissionsAdded: string[];
  permissionsRemoved: string[];
  mfa: boolean;
  shared: boolean;
  hidden: boolean;
  moduleRoles: ModuleRoles | null;
};
const small =
  "inline-flex h-10 items-center justify-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50";
const fr = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });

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
}: {
  prefix: string;
  packs: readonly PackCode[];
  roles: ModuleRoles;
  role: Role | null;
  isOwner: boolean;
}) {
  const defs = MODULE_ROLES.filter((d) => packs.includes(d.code));
  const full = GRANTABLE_ROLES.filter((r) => r !== "admin" || isOwner);
  return (
    <div className="space-y-3" data-module-roles>
      <fieldset>
        <legend className="text-meta font-medium text-fg/90">Rôles (un ou plusieurs)</legend>
        <p className="mb-2 text-xs text-muted">
          La personne ne voit que ses modules. « Aucun » : le module n&apos;apparaît pas pour elle.
        </p>
        {role !== null && (
          // Audit total v0.700 AX-06 (v0.702) : avec un rôle complet, les cartes « Aucun » allumées faisaient croire à
          // un accès nul ; on dit ce qui compte vraiment.
          <p className="mb-2 rounded-lg border border-accent/30 bg-accent/5 p-2 text-xs text-fg" data-full-role-note>
            Rôle complet actuel : <strong>{ROLE_LABEL[role]}</strong>. Il donne déjà ses accès sur tous les modules ;
            les choix par module ci-dessous ne comptent que si vous retirez le rôle complet.
          </p>
        )}
        {/* Audit Réglages RG-03 (16/12/2026) : une carte par module et 3 gros choix, lisibles sur téléphone (avant : tableau plus large que l'écran). */}
        {/* Audit design D-25 (v0.722) : quand un rôle complet s'applique, les cartes passent en pointillés au lieu d'être
            pâlies (le texte pâli ne se lisait plus assez). */}
        <div
          className={`grid gap-2 lg:grid-cols-2 ${role !== null ? "[&_label]:border-dashed [&>div]:border-dashed" : ""}`}
        >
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
              <div className="grid grid-cols-3 gap-1.5">
                {MODULE_ROLE_LEVELS.map((l) => (
                  <label
                    key={l}
                    htmlFor={`${prefix}-${d.code}-${l}`}
                    className="flex min-h-11 cursor-pointer items-center justify-center rounded-btn border border-border bg-surface-2/60 px-2 py-1.5 text-center text-xs font-semibold leading-tight text-fg has-[:checked]:border-accent has-[:checked]:bg-accent has-[:checked]:text-white has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent"
                  >
                    <input
                      type="radio"
                      name={`mr_${d.code}`}
                      value={l}
                      defaultChecked={(roles[d.code] ?? "aucun") === l}
                      id={`${prefix}-${d.code}-${l}`}
                      className="sr-only"
                    />
                    {MODULE_ROLE_LEVEL_LABEL[l]}
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
      </fieldset>
      <details open={role !== null} className="text-sm">
        <summary className="cursor-pointer text-xs font-medium text-muted hover:text-fg">
          Ou donner un rôle complet (directeur, administrateur, comptable…)
        </summary>
        <div className="mt-2 max-w-sm">
          <Label htmlFor={`${prefix}-role`}>Rôle complet</Label>
          <Select id={`${prefix}-role`} name="role" defaultValue={role ?? ""}>
            <option value="">Aucun : rôles par module ci-dessus</option>
            {full.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </Select>
          <p className="mt-1 text-xs text-muted">Un rôle complet remplace les rôles par module.</p>
        </div>
      </details>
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
}) {
  const allChecked = all && !restricted;
  return (
    <>
      <ModuleRolesField
        prefix={prefix}
        packs={packs}
        roles={moduleRoles}
        role={role === "module" ? null : role}
        isOwner={isOwner}
      />
      <fieldset className="space-y-2 text-sm">
        <legend className="mb-1.5 text-meta font-medium text-fg/90">Établissements</legend>
        {restricted ? (
          <>
            <input type="hidden" name="scope" value="restreint" />
            <p className="text-xs text-muted">
              Vous ne pouvez donner accès qu&apos;aux établissements de votre périmètre :
            </p>
          </>
        ) : (
          <>
            <label className="flex items-center gap-2">
              <input type="radio" name="scope" value="tous" defaultChecked={allChecked} className="h-4 w-4 shrink-0" />{" "}
              Tous (y compris les futurs)
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="scope"
                value="restreint"
                defaultChecked={!allChecked}
                className="h-4 w-4 shrink-0"
              />{" "}
              Seulement :
            </label>
          </>
        )}
        <div className="flex flex-wrap gap-2 pl-6">
          {ests.map((e) => (
            <label
              key={e.id}
              className="flex min-h-9 cursor-pointer items-center gap-2 rounded-btn border border-border bg-surface px-3 text-meta font-medium shadow-xs hover:border-border-strong"
            >
              <input
                type="checkbox"
                name="establishmentIds"
                value={e.id}
                defaultChecked={selected.includes(e.id)}
                className="h-4 w-4 shrink-0"
              />
              {e.name}
            </label>
          ))}
        </div>
      </fieldset>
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
  isOwner,
  restricted,
}: {
  members: Member[];
  ests: Est[];
  packs: readonly PackCode[];
  isOwner: boolean;
  restricted: boolean;
}) {
  return (
    <div className="space-y-4">
      <ul className="divide-y divide-border">
        {members.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4 first:pt-0" data-member={m.email}>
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
                {!m.moduleRoles && (m.permissionsAdded.length > 0 || m.permissionsRemoved.length > 0) && (
                  <Badge tone="warning">
                    réglage fin{m.permissionsAdded.length ? ` +${m.permissionsAdded.length}` : ""}
                    {m.permissionsRemoved.length ? ` −${m.permissionsRemoved.length}` : ""}
                  </Badge>
                )}
                {m.hidden && <Badge tone="neutral">compte d&apos;une autre organisation</Badge>}
                {!m.hidden &&
                  !m.lastLoginAt &&
                  (m.pendingInviteUntil ? (
                    <Badge tone="warning">invitation en attente</Badge>
                  ) : (
                    <Badge tone="neutral">jamais connecté</Badge>
                  ))}
              </div>
              <p className="mt-1 text-meta leading-snug text-muted">
                {m.email} ·{" "}
                {m.all
                  ? "Tous les établissements"
                  : m.establishments.map((e) => e.name).join(", ") || "Aucun établissement"}
                {m.lastLoginAt ? ` · dernière connexion ${fr(m.lastLoginAt)}` : ""}
              </p>
            </div>
            {(m.customizable || m.editable) && (
              <Link
                href={`/administration/membres/${m.id}`}
                className="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg no-underline shadow-xs hover:border-border-strong hover:bg-surface-2"
                data-manage-access
              >
                Gérer l&apos;accès
              </Link>
            )}
          </li>
        ))}
      </ul>
      <details className="rounded-xl border border-border bg-surface-2/60 p-4 sm:p-5" data-invite>
        <summary
          className="inline-flex h-10 cursor-pointer list-none items-center gap-2 rounded-btn bg-accent px-4 text-sm font-semibold text-white [&::-webkit-details-marker]:hidden"
          data-invite-open
        >
          <Plus aria-hidden className="h-4 w-4" />
          Inviter un membre
        </summary>
        <div className="mt-4">
          <ActionForm action={inviteMemberAction} reset submit="Inviter" pending="Invitation…" buttonClass={small}>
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
                <Input id="inv-email" name="email" type="email" required autoComplete="off" />
              </div>
            </div>
            <RoleScope prefix="inv" ests={ests} packs={packs} isOwner={isOwner} restricted={restricted} />
            {/* RG-17 : un salarié a son accès depuis sa fiche Équipe (planning, bulletins, absences). */}
            <p className="text-xs text-muted">
              Pour un salarié, ouvrez plutôt son accès depuis sa fiche :{" "}
              <Link href="/equipe" className="font-semibold text-accent underline" data-team-link>
                Ouvrir l&apos;Équipe
              </Link>
              .
            </p>
          </ActionForm>
        </div>
      </details>
    </div>
  );
}
