import { requirePage } from "@/lib/auth/session";
import { SettingsGroup, SettingsLink } from "@/components/ui/settings-list";
import { History, LayoutGrid, Plug, Store, Users } from "lucide-react";
import { hasPermission } from "@/lib/auth/permissions";
import { listEstablishments } from "@/lib/services/account/structure";
import { PACKS, pathHidden, viewOf } from "@/lib/modules/packs";
import { nomsComptesARelier } from "@/lib/modules/comptes-a-relier";
import { lieux } from "@/lib/format/lieux";
import { pluriel } from "@/lib/format/pluriel";

type Session = Awaited<ReturnType<typeof requirePage>>;

/** « Mon établissement » : les réglages que ce compte peut ouvrir ; rien si aucun (C18-043). */
export function EstablishmentGroup({
  s,
  canStructure,
  ests,
  opens,
}: {
  s: Session;
  canStructure: boolean;
  ests: Awaited<ReturnType<typeof listEstablishments>>;
  /** Page présente dans l'application ouverte. */
  opens: (href: string) => boolean;
}) {
  const view = viewOf(s.org);
  const comptes = nomsComptesARelier(s.ctx, view);
  const openPacks = PACKS.filter((p) => view.packs.includes(p.code) && !pathHidden(p.dashboard, view)).map(
    (p) => p.label,
  );
  const structure = canStructure && opens("/administration");
  const team = hasPermission(s.ctx, "members.manage") && opens("/administration/membres");
  const modules = canStructure && opens("/administration/modules");
  const links = comptes.length > 0 && opens("/administration/connexions");
  const journal = hasPermission(s.ctx, "audit.view") && opens("/administration/journal");
  if (!structure && !team && !modules && !links && !journal) return null;
  return (
    <SettingsGroup title="Mon établissement" data-establishment-group>
      {structure && (
        <SettingsLink
          href="/administration"
          icon={Store}
          label="Mes restaurants"
          hint={
            ests.length ? lieux(ests.map(({ e }) => e.name)) : "Sociétés, restaurants, adresses, mentions employeur"
          }
          value={ests.length ? pluriel(ests.length, "restaurant") : undefined}
        />
      )}
      {team && (
        <SettingsLink
          href="/administration/membres"
          icon={Users}
          label="Équipe et accès"
          hint="Qui se connecte, et à quoi"
        />
      )}
      {/* Audit du 23/12 (CO-02) : la page Modules demande le droit de voir la structure. */}
      {modules && (
        <SettingsLink
          href="/administration/modules"
          icon={LayoutGrid}
          label="Modules"
          hint={openPacks.length ? openPacks.join(", ") : "Réglages de chaque module"}
        />
      )}
      {links && (
        <SettingsLink href="/administration/connexions" icon={Plug} label="Connexions" hint={comptes.join(", ")} />
      )}
      {journal && (
        <SettingsLink
          href="/administration/journal"
          icon={History}
          label="Journal et données"
          hint="Qui a fait quoi, export de mes données"
        />
      )}
    </SettingsGroup>
  );
}
