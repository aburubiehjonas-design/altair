import { DOC_CATEGORIES, SENSITIVITY, sensitivityLabel } from "@/lib/business-docs/rules";
import { Input, Label, Select } from "@/components/ui/primitives";

type D = {
  establishmentId: string;
  category: string;
  title: string;
  party: string | null;
  reference: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  reminderDays: number;
  annualCost: string | null;
  notes: string | null;
  noticeOn?: string | null;
  sensitivity?: string;
};
const area =
  "min-h-20 w-full rounded-btn border border-border px-3 py-2 text-base text-fg placeholder:text-muted lg:text-sm";

/** Champs d'un document (ajout et modification). */
export function DocFields({
  d,
  establishments,
  category,
  hasFile,
  canRestricted = true,
}: {
  d?: D;
  establishments: { id: string; name: string }[];
  category?: string;
  hasFile?: boolean;
  canRestricted?: boolean;
}) {
  const levels = SENSITIVITY.filter((l) => canRestricted || l !== "restreint");
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div>
        <Label htmlFor="d-cat" required>
          Catégorie
        </Label>
        <Select id="d-cat" name="category" required defaultValue={d?.category ?? category ?? ""}>
          <option value="" disabled>
            Choisir…
          </option>
          {DOC_CATEGORIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
              {c.hint ? ` (${c.hint})` : ""}
            </option>
          ))}
        </Select>
      </div>
      {establishments.length > 1 ? (
        <div>
          <Label htmlFor="d-est">Établissement</Label>
          <Select id="d-est" name="establishmentId" defaultValue={d?.establishmentId ?? establishments[0]?.id}>
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
      ) : (
        <input type="hidden" name="establishmentId" value={d?.establishmentId ?? establishments[0]?.id ?? ""} />
      )}
      <div className="sm:col-span-2">
        <Label htmlFor="d-title" required>
          Intitulé
        </Label>
        <Input
          id="d-title"
          name="title"
          required
          maxLength={120}
          defaultValue={d?.title ?? ""}
          placeholder="Ex. Assurance multirisque, Contrôle des extincteurs"
        />
      </div>
      <div>
        <Label htmlFor="d-party">Organisme</Label>
        <Input
          id="d-party"
          name="party"
          maxLength={120}
          defaultValue={d?.party ?? ""}
          placeholder="Assureur, bailleur, prestataire…"
        />
      </div>
      <div>
        <Label htmlFor="d-ref">Référence</Label>
        <Input
          id="d-ref"
          name="reference"
          maxLength={80}
          defaultValue={d?.reference ?? ""}
          placeholder="N° de contrat, de police…"
        />
      </div>
      <div>
        <Label htmlFor="d-issued">Date du document</Label>
        <Input id="d-issued" name="issuedOn" type="date" defaultValue={d?.issuedOn ?? ""} />
      </div>
      <div>
        <Label htmlFor="d-exp">Échéance</Label>
        <Input id="d-exp" name="expiresOn" type="date" defaultValue={d?.expiresOn ?? ""} />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="d-notice">
          Date de préavis (date limite pour résilier ou dénoncer, d&apos;après votre contrat)
        </Label>
        <Input id="d-notice" name="noticeOn" type="date" defaultValue={d?.noticeOn ?? ""} />
        <p className="mt-1 text-xs text-muted">
          Facultatif. Date que vous saisissez : ALTAIR ne calcule aucun délai de préavis et vous prévient avant cette
          date.
        </p>
      </div>
      <div>
        <Label htmlFor="d-rem">Me prévenir (jours avant)</Label>
        <Input
          id="d-rem"
          name="reminderDays"
          type="number"
          inputMode="numeric"
          min={0}
          max={365}
          defaultValue={d?.reminderDays ?? ""}
          placeholder="Selon la catégorie"
        />
      </div>
      <div>
        <Label htmlFor="d-cost">Coût annuel TTC</Label>
        <Input
          id="d-cost"
          name="annualCost"
          inputMode="decimal"
          defaultValue={d?.annualCost ? String(Number(d.annualCost)).replace(".", ",") : ""}
          placeholder="Facultatif"
        />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="d-sens">Confidentialité</Label>
        <Select id="d-sens" name="sensitivity" defaultValue={d?.sensitivity ?? ""}>
          <option value="">Selon la catégorie</option>
          {levels.map((l) => (
            <option key={l} value={l}>
              {sensitivityLabel(l)}
            </option>
          ))}
        </Select>
        <p className="mt-1 text-xs text-muted">
          Au minimum : selon la catégorie (banque et impôts en accès restreint ; bail, contrats et société
          confidentiels). Un niveau plus bas que celui de la catégorie n&apos;est pas appliqué. Les téléchargements des
          documents confidentiels et restreints sont enregistrés.
        </p>
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="d-file">{hasFile ? "Remplacer le fichier" : "Fichier"} (PDF ou photo, 4,5 Mo au plus)</Label>
        <input
          id="d-file"
          name="file"
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          capture="environment"
          className="block w-full text-sm file:mr-3 file:h-11 file:rounded-btn file:border file:border-solid file:border-border file:bg-surface file:px-4 file:text-sm file:font-semibold file:text-fg lg:file:h-9"
        />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="d-notes">Notes</Label>
        <textarea
          id="d-notes"
          name="notes"
          maxLength={2000}
          defaultValue={d?.notes ?? ""}
          className={area}
          placeholder="Garanties, préavis de résiliation, contact…"
        />
      </div>
    </div>
  );
}
