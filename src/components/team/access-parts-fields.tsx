import { ACCESS_PARTS, ACCESS_PART_LABEL, type AccessPart } from "@/lib/team/access-parts";

/** Cases cumulables « Espace salarié », « HACCP », « RH et planning » (une, deux ou les trois). */
export function AccessPartsFields({ defaults = ["espace", "haccp"], form, legend = "Accès donnés" }: { defaults?: readonly AccessPart[]; form?: string; legend?: string }) {
  return (
    <fieldset className="space-y-1.5 text-sm">
      <legend className="mb-1.5 text-[13px] font-medium text-fg/90">{legend} (cochez un ou plusieurs)</legend>
      {ACCESS_PARTS.map((p) => (
        <label key={p} className="flex items-start gap-2">
          <input type="checkbox" name="parts" value={p} form={form} defaultChecked={defaults.includes(p)} className="mt-0.5 h-4 w-4" />
          <span><span className="font-medium">{ACCESS_PART_LABEL[p].label}</span> <span className="text-xs text-muted">· {ACCESS_PART_LABEL[p].hint}</span></span>
        </label>
      ))}
    </fieldset>
  );
}
