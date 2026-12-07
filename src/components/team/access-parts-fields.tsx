import { ACCESS_PARTS, ACCESS_PART_LABEL, type AccessPart } from "@/lib/team/access-parts";
import { appsForPart } from "@/lib/team/app-install";

/**
 * Cases cumulables « Mon planning », « Espace salarié », « HACCP », « RH et planning ».
 * v0.256 (demande du porteur) : à côté de chaque accès, le lien de l'application à installer au lieu du descriptif ;
 * `origin` (adresse du site) affiche le lien complet, à copier ou à envoyer.
 */
export function AccessPartsFields({ defaults = ["planning"], form, legend = "Accès donnés", origin = "" }: { defaults?: readonly AccessPart[]; form?: string; legend?: string; origin?: string }) {
  return (
    <fieldset className="space-y-1.5 text-sm" data-access-parts>
      <legend className="mb-1.5 text-[13px] font-medium text-fg/90">{legend} (cochez un ou plusieurs)</legend>
      {ACCESS_PARTS.map((p) => (
        <div key={p} className="flex items-start gap-2">
          <input type="checkbox" id={`part-${p}${form ? `-${form}` : ""}`} name="parts" value={p} form={form} defaultChecked={defaults.includes(p)} className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0">
            <label htmlFor={`part-${p}${form ? `-${form}` : ""}`} className="cursor-pointer font-medium">{ACCESS_PART_LABEL[p].label}</label>{" "}
            {appsForPart(p).map((a, i) => (
              <span key={a.path} className="text-xs text-muted">{i === 0 ? "· " : " · "}<a href={a.path} target="_blank" rel="noopener" className="break-all text-accent underline underline-offset-2" title={`Lien de l'application ${a.name}`} data-app-link={a.path}>{origin ? `${origin}${a.path}` : a.path}</a></span>
            ))}
          </span>
        </div>
      ))}
    </fieldset>
  );
}
