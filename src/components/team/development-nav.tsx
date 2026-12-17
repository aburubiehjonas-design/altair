import { SubNav } from "@/components/shell/sub-nav";
import { teamDevelopmentVisible } from "@/lib/modules/packs";

/** Onglets du développement de l'équipe (v0.161). Les entretiens ne s'affichent qu'aux rôles qui les gèrent (team.manage). */
export function DevelopmentNav({ canManage }: { canManage: boolean }) {
  // Recrutement, intégration, formations, entretiens et compétences masqués (demande du porteur, 05/12/2026) : plus d'onglets.
  if (!teamDevelopmentVisible()) return null;
  return (
    <SubNav
      label="Équipe"
      items={[
        { href: "/equipe", label: "Salariés", exact: true },
        { href: "/equipe/recrutement", label: "Recrutement" },
        { href: "/equipe/integration", label: "Intégration" },
        { href: "/equipe/formations", label: "Formations" },
        ...(canManage ? [{ href: "/equipe/entretiens", label: "Entretiens" }] : []),
        { href: "/equipe/competences", label: "Compétences" },
      ]}
    />
  );
}

export const textareaClass = "w-full rounded-btn border border-border px-3 py-2 text-sm text-fg";
export const fieldLabel = "mb-1.5 block text-meta font-medium text-fg/90";
