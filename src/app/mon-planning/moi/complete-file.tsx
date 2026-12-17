import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import { NATIONALITIES } from "@/lib/team/nationalities";
import type { SelfFillField } from "@/lib/services/account/onboarding";
import { completeMyFileAction } from "../espace-actions";

const LABEL: Record<SelfFillField, string> = {
  birthDate: "Date de naissance",
  birthPlace: "Commune de naissance",
  nationality: "Nationalité",
  addressLine: "Adresse",
  postalCode: "Code postal",
  city: "Ville",
  emergencyContact: "Personne à prévenir",
  emergencyPhone: "Son téléphone",
  socialSecurity: "Numéro de sécurité sociale",
  iban: "IBAN (pour votre salaire)",
};

/** Mon espace › Moi : ce qui manque sur la fiche, rempli par le salarié lui-même (audit RH R-13). */
export function CompleteMyFile({ missing }: { missing: SelfFillField[] }) {
  return (
    <section className="mb-4 rounded-2xl border border-accent/30 bg-accent-soft/40 px-4 py-4" data-complete-file>
      <h2 className="text-body font-bold text-fg">Complétez votre fiche</h2>
      <p className="mb-3 text-xs text-muted">
        {missing.length} information{missing.length > 1 ? "s" : ""} manque{missing.length > 1 ? "nt" : ""} pour votre
        contrat et votre salaire. Votre responsable vérifie ensuite. Sécurité sociale et IBAN sont chiffrés.
      </p>
      <ActionForm action={completeMyFileAction} submit="Enregistrer" className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          {missing.map((k) => (
            <div key={k} className={k === "postalCode" || k === "city" || k === "birthDate" ? "" : "col-span-2"}>
              <Label htmlFor={`cf-${k}`}>{LABEL[k]}</Label>
              {k === "nationality" ? (
                <Select id={`cf-${k}`} name={k} defaultValue="">
                  <option value="">Choisir</option>
                  {NATIONALITIES.map(([c, n]) => (
                    <option key={c} value={n}>
                      {n} ({c})
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  id={`cf-${k}`}
                  name={k}
                  type={k === "birthDate" ? "date" : k === "emergencyPhone" ? "tel" : "text"}
                  inputMode={k === "socialSecurity" ? "numeric" : k === "postalCode" ? "numeric" : undefined}
                  autoComplete={
                    k === "addressLine"
                      ? "street-address"
                      : k === "postalCode"
                        ? "postal-code"
                        : k === "city"
                          ? "address-level2"
                          : k === "birthDate"
                            ? "bday"
                            : "off"
                  }
                />
              )}
            </div>
          ))}
        </div>
      </ActionForm>
    </section>
  );
}
