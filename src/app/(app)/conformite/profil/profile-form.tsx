import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import { ALCOHOL_LICENCES, ERP_CATEGORIES, type RegulatoryProfile } from "@/lib/compliance/rules";
import { saveProfileAction } from "../actions";

const TRI: { key: keyof RegulatoryProfile; label: string }[] = [
  { key: "onSite", label: "Service sur place" },
  { key: "takeaway", label: "Vente à emporter" },
  { key: "delivery", label: "Livraison" },
  { key: "terrace", label: "Terrasse" },
  { key: "music", label: "Diffusion de musique" },
  { key: "cameras", label: "Caméras (vidéosurveillance)" },
  { key: "fryer", label: "Friteuse" },
  { key: "minorsEmployed", label: "Salariés mineurs" },
  { key: "foreignWorkers", label: "Salariés soumis à autorisation de travail" },
  { key: "franchise", label: "Franchise" },
];
const triValue = (v: boolean | null | undefined) => (v === true ? "oui" : v === false ? "non" : "");

/** Profil réglementaire : seulement ce que le restaurateur saisit ; tout est facultatif (« Non renseigné » par défaut). */
export function ProfileForm({
  establishmentId,
  profile,
  disabled,
}: {
  establishmentId: string;
  profile: RegulatoryProfile | null;
  disabled: boolean;
}) {
  const p = profile;
  const fields = (
    <fieldset disabled={disabled} className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {TRI.map((t) => (
        <div key={t.key}>
          <Label htmlFor={`p-${t.key}`}>{t.label}</Label>
          <Select id={`p-${t.key}`} name={t.key} defaultValue={triValue(p?.[t.key] as boolean | null | undefined)}>
            <option value="">Non renseigné</option>
            <option value="oui">Oui</option>
            <option value="non">Non</option>
          </Select>
        </div>
      ))}
      <div>
        <Label htmlFor="p-alcoholLicence">Licence de boissons</Label>
        <Select id="p-alcoholLicence" name="alcoholLicence" defaultValue={p?.alcoholLicence ?? ""}>
          <option value="">Non renseignée</option>
          {ALCOHOL_LICENCES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="p-erpCategory">Catégorie ERP (si connue)</Label>
        <Select id="p-erpCategory" name="erpCategory" defaultValue={p?.erpCategory ?? ""}>
          <option value="">Inconnue</option>
          {ERP_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}e catégorie
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="p-erpType">Type ERP (si connu)</Label>
        <Input id="p-erpType" name="erpType" maxLength={20} defaultValue={p?.erpType ?? ""} placeholder="Ex. N" />
      </div>
      <div>
        <Label htmlFor="p-seatingCapacity">Capacité d&apos;accueil (places)</Label>
        <Input
          id="p-seatingCapacity"
          name="seatingCapacity"
          inputMode="numeric"
          defaultValue={p?.seatingCapacity ?? ""}
        />
      </div>
      <div>
        <Label htmlFor="p-headcountDeclared">Effectif déclaré par l&apos;établissement</Label>
        <Input
          id="p-headcountDeclared"
          name="headcountDeclared"
          inputMode="numeric"
          defaultValue={p?.headcountDeclared ?? ""}
        />
      </div>
      <div className="sm:col-span-2 lg:col-span-3">
        <Label htmlFor="p-notes">Notes</Label>
        <Input id="p-notes" name="notes" maxLength={1000} defaultValue={p?.notes ?? ""} />
      </div>
    </fieldset>
  );
  if (disabled)
    return (
      <div className="space-y-3">
        {fields}
        <p className="text-xs text-muted">Votre rôle permet de consulter ce profil, pas de le modifier.</p>
      </div>
    );
  return (
    <ActionForm action={saveProfileAction} hidden={{ establishmentId }} submit="Enregistrer le profil">
      {fields}
    </ActionForm>
  );
}
