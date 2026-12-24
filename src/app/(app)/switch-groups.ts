import "server-only";
import { HELP_GROUP, SWITCH_LIMIT, type SwitchGroup } from "@/components/shell/org-switcher-groups";
import { withoutTenant } from "@/lib/db/tenant";
import { listUserOrganizations } from "@/lib/services/core/access";
import { listSwitchTargets } from "@/lib/services/platform/platform-admin";
import { managedGroupNames } from "@/lib/services/account/establishment-groups";
import { logged } from "@/lib/fallback";

type Org = { id: string; name: string; isDemo?: boolean };
const own = (orgs: readonly Org[]) => orgs.map((o) => ({ id: o.id, label: `${o.name}${o.isDemo ? " (démo)" : ""}` }));

/**
 * Groupes du sélecteur sous le logo (v0.307). Compte ordinaire : ses sociétés. Équipe ALTAIR : ses sociétés, puis les
 * restaurants clients ; pendant une assistance, le client ouvert en tête, puis « Mon compte » pour revenir. Au plus
 * SWITCH_LIMIT clients : au-delà, `more` est vrai et le sélecteur cherche sur le serveur (C14-041).
 */
export async function organizationSwitchGroups(
  s: {
    orgs: readonly Org[];
    user: { id: string; platformAdmin: boolean };
    assistance: { adminId: string } | null;
  },
  q = "",
): Promise<SwitchGroup[]> {
  const teamId = s.assistance?.adminId ?? (s.user.platformAdmin ? s.user.id : null);
  if (!teamId) {
    // Gérant d'un groupe d'établissements (v0.343) : le nom du groupe au-dessus de ses restaurants.
    const names = s.orgs.length > 1 ? await managedGroupNames(s.user.id).catch(logged("switch-groups", [])) : [];
    return [{ label: names.length ? names.join(" · ") : null, options: own(s.orgs) }];
  }
  // Sans isolation (ADR-180) : liste des clients de la plateforme et sociétés de l'administrateur pendant l'assistance.
  const [targets, mine] = await Promise.all([
    listSwitchTargets(teamId, { q, limit: SWITCH_LIMIT + 1 }).catch(logged("switch-groups", [])),
    s.assistance ? withoutTenant(() => listUserOrganizations(teamId)) : Promise.resolve(null),
  ]);
  const shown = new Set(s.orgs.map((o) => o.id));
  const more = targets.length > SWITCH_LIMIT;
  const clients = targets
    .slice(0, SWITCH_LIMIT)
    .filter((t) => !shown.has(t.id))
    .map((t) => {
      const others = t.establishments.filter((e) => e.trim().toLowerCase() !== t.name.trim().toLowerCase());
      return {
        id: t.id,
        label: `${t.name}${others.length ? ` · ${others.join(", ")}` : ""}${t.available ? "" : " (indisponible)"}`,
        disabled: !t.available,
      };
    });
  const groups: SwitchGroup[] = s.assistance
    ? [
        { label: "Restaurant ouvert", options: own(s.orgs) },
        { label: "Mon compte", options: own((mine ?? []).filter((o) => !shown.has(o.id))) },
      ]
    : [{ label: clients.length ? "Mon compte" : null, options: own(s.orgs) }];
  if (clients.length) groups.push({ label: HELP_GROUP, options: clients, more });
  return groups.filter((g) => g.options.length);
}
