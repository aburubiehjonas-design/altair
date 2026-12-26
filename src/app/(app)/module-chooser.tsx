import { Boxes, CalendarRange, LineChart, Megaphone, ShieldCheck, type LucideIcon } from "lucide-react";
import { PACKS, type PackCode } from "@/lib/modules/packs";
import { Alert, PageHeader, buttonClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { saveModulePacksAction } from "./actions";
import { RemonteEnHaut } from "./remonte-en-haut";

const PACK_ICON: Record<PackCode, LucideIcon> = {
  haccp: ShieldCheck,
  rh: CalendarRange,
  achats: Boxes,
  marketing: Megaphone,
  finance: LineChart,
};

export type ChooserSummary = {
  companyName: string;
  establishmentName: string | null;
  address: string | null;
  filled: string[];
};

/**
 * Première connexion d'un restaurant inscrit (v0.348, demande du porteur du 12/12/2026) : les modules ne se choisissent plus à
 * l'inscription mais ici. Rien n'est coché d'avance ; un, plusieurs ou tous. Modifiable ensuite depuis l'accueil.
 */
export function ModuleChooser({ firstName, summary }: { firstName: string; summary: ChooserSummary }) {
  return (
    <div data-module-chooser>
      <RemonteEnHaut />
      <PageHeader
        eyebrow={summary.companyName}
        title={`Bienvenue${firstName ? `, ${firstName}` : ""}. Quels modules voulez-vous utiliser ?`}
        description="Cochez un, plusieurs ou tous les modules. Modifiable ensuite depuis l'accueil."
      />
      <div className="mb-6">
        <Alert tone="success" title="Votre compte est prêt.">
          {summary.companyName}
          {summary.establishmentName ? (
            <>
              {" "}
              et le restaurant «&nbsp;{summary.establishmentName}&nbsp;»
              {summary.address ? <> ({summary.address})</> : null}
            </>
          ) : null}{" "}
          sont enregistrés
          {summary.filled.length ? <>, avec {summary.filled.join(", ")}</> : null}. Tout se modifie dans Réglages › Mes
          restaurants.
        </Alert>
      </div>
      <ActionForm
        action={saveModulePacksAction}
        submit="Commencer avec ces modules"
        buttonClass={buttonClass("primary") + " mt-2"}
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PACKS.map((p) => {
            const I = PACK_ICON[p.code];
            return (
              <label
                key={p.code}
                data-choose-pack={p.code}
                style={
                  {
                    "--tone": `var(--mod-${p.code})`,
                    "--tone-soft": `var(--mod-${p.code}-soft)`,
                  } as React.CSSProperties
                }
                className="relative flex cursor-pointer flex-col rounded-2xl border-2 border-border bg-surface p-5 shadow-xs hover:border-border-strong has-[:checked]:border-accent has-[:checked]:bg-accent-soft/40"
              >
                <input
                  type="checkbox"
                  name="packs"
                  value={p.code}
                  className="absolute right-4 top-4 h-5 w-5 accent-[var(--accent)]"
                />
                <span
                  aria-hidden
                  className="mb-3 grid h-11 w-11 place-items-center rounded-xl bg-[var(--tone-soft)] text-[var(--tone)]"
                >
                  <I className="h-5 w-5" />
                </span>
                <span className="mb-1 pr-6 text-lead font-bold tracking-[-0.02em] text-fg">{p.label}</span>
                <span className="text-sm leading-snug text-muted">{p.pitch}</span>
              </label>
            );
          })}
        </div>
      </ActionForm>
    </div>
  );
}
