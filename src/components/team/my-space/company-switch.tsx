import { Building2 } from "lucide-react";
import { switchMyCompanyAction } from "@/app/mon-planning/espace-actions";
import { ActionForm } from "@/components/ui/action-form";

/**
 * Salarié de deux sociétés avec le même compte (appli Planning, tour 35) : une alerte ouvrait bien l'autre société, mais rien
 * ne disait laquelle était affichée ni comment revenir. Absent pour une seule société.
 */
export function CompanySwitch({ orgs, current }: { orgs: { id: string; name: string }[]; current: string | null }) {
  if (orgs.length < 2) return null;
  const open = orgs.find((o) => o.id === current);
  return (
    <details className="group mb-4 rounded-2xl border border-border bg-surface px-4 shadow-xs" data-company-switch>
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 text-sm">
        <Building2 className="h-4 w-4 shrink-0 text-accent" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-semibold text-fg">{open?.name ?? "Choisir une société"}</span>
        <span className="shrink-0 text-sm font-semibold text-accent">Changer</span>
      </summary>
      <div className="border-t border-border py-2">
        {orgs
          .filter((o) => o.id !== current)
          .map((o) => (
            <ActionForm
              key={o.id}
              action={switchMyCompanyAction}
              hidden={{ organizationId: o.id }}
              submit={o.name}
              pending="Ouverture…"
              className="space-y-0"
              buttonClass="flex min-h-11 w-full items-center text-left text-sm font-semibold text-fg"
            ></ActionForm>
          ))}
      </div>
    </details>
  );
}
