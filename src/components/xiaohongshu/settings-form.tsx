import { ActionForm } from "@/components/ui/action-form";
import { DaysField } from "@/components/social/days-field";
import { Input, Label } from "@/components/ui/primitives";
import { saveXhsSettingsAction } from "@/app/(app)/xiaohongshu/actions";

export type XhsToggle = { key: string; label: string; hint?: string; on: boolean };

/** Cases à cocher enregistrées ensemble, par établissement (lecture seule sans le droit de gérer). */
export function XhsSettingsForm({
  establishmentId,
  toggles,
  manage,
  rhythm,
}: {
  establishmentId: string;
  toggles: XhsToggle[];
  manage: boolean;
  /** Jours (1 = lundi) et heure des publications avec photo. */
  rhythm?: { weekdays: readonly number[]; time: string };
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
  const days = rhythm && (
    <div className="mb-3 flex flex-wrap items-start gap-x-6 gap-y-4">
      <DaysField days={rhythm.weekdays} disabled={!manage} />
      <div>
        <Label htmlFor="autoTime">Heure (Paris)</Label>
        <Input
          id="autoTime"
          name="autoTime"
          type="time"
          required
          defaultValue={rhythm.time}
          disabled={!manage}
          className="w-32"
        />
      </div>
    </div>
  );
  if (!manage)
    return (
      <>
        {days}
        {boxes}
      </>
    );
  return (
    <ActionForm
      key={establishmentId}
      action={saveXhsSettingsAction}
      hidden={{ establishmentId, keys: toggles.map((t) => t.key).join(",") }}
      lus={{
        ...Object.fromEntries(toggles.map((t) => [t.key, t.on ? "on" : ""])),
        ...(rhythm ? { weekdays: rhythm.weekdays.join(","), autoTime: rhythm.time } : {}),
      }}
      submit="Enregistrer"
    >
      {days}
      {boxes}
    </ActionForm>
  );
}
