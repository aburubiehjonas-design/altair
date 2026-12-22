import { ActionForm } from "@/components/ui/action-form";
import { saveXhsSettingsAction } from "@/app/(app)/xiaohongshu/actions";

export type XhsToggle = { key: string; label: string; hint?: string; on: boolean };

/** Cases à cocher enregistrées ensemble, par établissement (lecture seule sans le droit de gérer). */
export function XhsSettingsForm({
  establishmentId,
  toggles,
  manage,
}: {
  establishmentId: string;
  toggles: XhsToggle[];
  manage: boolean;
}) {
  const boxes = (
    <ul className="divide-y divide-border">
      {toggles.map((t) => (
        <li key={t.key}>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 py-3">
            <input
              type="checkbox"
              name={t.key}
              defaultChecked={t.on}
              disabled={!manage}
              className="mt-0.5 h-5 w-5 shrink-0 accent-accent"
            />
            <span className="text-sm">
              <span className="block font-semibold text-fg">{t.label}</span>
              {t.hint && <span className="mt-0.5 block leading-relaxed text-muted">{t.hint}</span>}
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
  if (!manage) return boxes;
  return (
    <ActionForm
      key={establishmentId}
      action={saveXhsSettingsAction}
      hidden={{ establishmentId, keys: toggles.map((t) => t.key).join(",") }}
      submit="Enregistrer"
    >
      {boxes}
    </ActionForm>
  );
}
