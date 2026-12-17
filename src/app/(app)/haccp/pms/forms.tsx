"use client";
import { useActionState } from "react";
import { Alert } from "@/components/ui/primitives";
import { savePmsSettingsAction, validatePmsAction, type PmsFormState } from "./actions";

const idle: PmsFormState = { status: "idle", message: null };
const input = "h-12 w-full rounded-btn border border-border bg-field px-3 text-base text-fg";
const area = "w-full rounded-btn border border-border bg-field px-3 py-2 text-base text-fg";
type Settings = {
  responsibleName: string | null;
  onSite: boolean | null;
  takeaway: boolean | null;
  delivery: boolean | null;
  waterSource: string | null;
  waterNote: string | null;
  wasteNote: string | null;
};
const tri = (v: boolean | null) => (v === null ? "" : v ? "oui" : "non");

function YesNo({ name, label, value }: { name: string; label: string; value: boolean | null }) {
  return (
    <label className="block text-meta font-medium text-fg">
      {label}
      <select name={name} defaultValue={tri(value)} className={`${input} mt-1.5 font-normal`}>
        <option value="">Non renseigné</option>
        <option value="oui">Oui</option>
        <option value="non">Non</option>
      </select>
    </label>
  );
}

/** Ce qu'ALTAIR ne peut pas deviner : responsable du plan, activité, eau, déchets. */
export function PmsSettingsForm({
  establishmentId,
  settings,
  waterSources,
}: {
  establishmentId: string;
  settings: Settings;
  waterSources: readonly { code: string; label: string }[];
}) {
  const [s, action, pending] = useActionState(savePmsSettingsAction, idle);
  return (
    <form action={action} className="space-y-4" data-testid="pms-settings">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <label className="block text-meta font-medium text-fg">
        Responsable du plan (nom et fonction)
        <input
          name="responsibleName"
          maxLength={120}
          defaultValue={settings.responsibleName ?? ""}
          placeholder="Ex. : chef de cuisine"
          className={`${input} mt-1.5 font-normal`}
        />
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <YesNo name="onSite" label="Repas sur place" value={settings.onSite} />
        <YesNo name="takeaway" label="Vente à emporter" value={settings.takeaway} />
        <YesNo name="delivery" label="Livraison" value={settings.delivery} />
      </div>
      <label className="block text-meta font-medium text-fg">
        Origine de l&apos;eau
        <select name="waterSource" defaultValue={settings.waterSource ?? ""} className={`${input} mt-1.5 font-normal`}>
          <option value="">Non renseignée</option>
          {waterSources.map((w) => (
            <option key={w.code} value={w.code}>
              {w.label}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-meta font-medium text-fg">
        Précision sur l&apos;eau (facultatif)
        <input
          name="waterNote"
          maxLength={300}
          defaultValue={settings.waterNote ?? ""}
          placeholder="Ex. : adoucisseur entretenu par…"
          className={`${input} mt-1.5 font-normal`}
        />
      </label>
      <label className="block text-meta font-medium text-fg">
        Déchets
        <textarea
          name="wasteNote"
          maxLength={600}
          rows={3}
          defaultValue={settings.wasteNote ?? ""}
          placeholder="Ex. : poubelles à pédale, local poubelles en cour, collecte de la ville chaque soir, huiles usagées reprises par un collecteur."
          className={`${area} mt-1.5 font-normal`}
        />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="h-12 w-full rounded-xl border border-border bg-surface text-base font-semibold text-fg hover:border-accent disabled:opacity-50"
      >
        {pending ? "Enregistrement…" : "Enregistrer"}
      </button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}

/** Le responsable valide le plan tel qu'il est affiché. */
export function PmsValidateButton({ establishmentId, label }: { establishmentId: string; label: string }) {
  const [s, action, pending] = useActionState(validatePmsAction, idle);
  return (
    <form action={action} data-testid="pms-validate">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <button
        type="submit"
        disabled={pending}
        className="h-12 w-full rounded-xl bg-accent px-4 text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
      >
        {pending ? "Validation…" : label}
      </button>
      <div aria-live="polite" className="mt-2">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}
