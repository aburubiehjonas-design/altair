import { pluriel } from "@/lib/format/pluriel";
import { ChevronDown } from "lucide-react";
import { viewNeededBy, visiblePermissionGroups } from "@/lib/auth/permission-catalog";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { getMemberAccess } from "@/lib/services/account/members-droits";
import { ActionForm } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/primitives";
import { applyJobProfileAction, resetMemberPermissionsAction, setMemberPermissionsAction } from "../../member-actions";
import { LinkedRights } from "./linked-rights";
import { profilesForRole } from "@/lib/auth/job-profiles";
import { small, type Member } from "./commun";

type Fine = Awaited<ReturnType<typeof getMemberAccess>>;

/** « Réglage fin » : droit par droit, pour le propriétaire seulement. */
export function FineAccess({
  m,
  fine,
  view,
  shown,
}: {
  m: Member;
  fine: Fine;
  view: ReturnType<typeof viewOf>;
  shown: string;
}) {
  const base = new Set<string>(fine.roleDefaults),
    added = new Set<string>(fine.added),
    removed = new Set<string>(fine.removed);
  const has = (p: string) => (base.has(p) && !removed.has(p)) || added.has(p);
  const { groups, hidden } = visiblePermissionGroups((slug) => moduleVisible(slug, view));
  // Geste → « Voir » dont il a besoin, quand les deux cases sont à l'écran.
  const items = groups.flatMap((g) => g.items);
  const links = items.flatMap((i) => {
    const view = items.find((x) => x.code === viewNeededBy(i.code));
    return view ? [{ code: i.code, label: i.label, view: view.code, viewLabel: view.label }] : [];
  });
  const diff = added.size + removed.size;
  return (
    <details
      className="group mb-4 rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs sm:p-5"
      data-fine-access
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
          <span className="w-full text-meta text-muted">Droit par droit, pris en compte dès sa prochaine page.</span>
        </span>
        <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" />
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
                <ul className="space-y-3 pb-4 pt-2 text-sm">
                  {g.items.map((i) => (
                    <li key={i.code}>
                      <label className="flex flex-wrap items-start gap-2" data-permission={i.code}>
                        <input
                          type="checkbox"
                          name="permissions"
                          value={i.code}
                          defaultChecked={has(i.code)}
                          className="h-5 w-5 shrink-0 accent-[var(--accent)]"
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
        {diff > 0 && base.size > 0 && (
          <ActionForm
            action={resetMemberPermissionsAction}
            hidden={{ id: m.id, shown }}
            submit="Revenir aux accès du rôle"
            buttonClass={small}
            confirm="Revenir aux accès du rôle ? Les accès ajoutés ou retirés un par un pour cette personne sont effacés. Il faudra les cocher à nouveau pour les remettre."
          />
        )}
      </div>
    </details>
  );
}
