"use client";
import { OpenedSince } from "@/components/ui/opened-since";
import { useActionState, useState, type ReactNode } from "react";
import { createEmployeeAction, updateEmployeeAction, type ActionState } from "./actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { ContractFields } from "./contract-fields";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { ChampsLus } from "@/components/ui/champs-lus";
import { AddressField } from "./address-field";
import { CountryField } from "@/components/ui/country-field";
import { WorkPermitsField } from "./work-permits-field";
import { employeeWorkPermits, type WorkPermit } from "@/lib/team/work-permits";

export type EmployeeValues = Partial<
  Record<
    | "establishmentId"
    | "team"
    | "gender"
    | "firstName"
    | "birthName"
    | "lastName"
    | "birthDate"
    | "birthPlace"
    | "birthCountry"
    | "birthDepartment"
    | "nationality"
    | "familySituation"
    | "workPermitType"
    | "workPermitNumber"
    | "workPermitExpiry"
    | "email"
    | "phone"
    | "addressLine"
    | "postalCode"
    | "city"
    | "emergencyContact"
    | "emergencyPhone"
    | "bic"
    | "accountHolder"
    | "medicalVisitDate"
    | "medicalVisitNextDue"
    | "notes",
    string | null
  >
> & { disability?: boolean; reinforcedMedical?: boolean; workPermits?: WorkPermit[] | null };

/** Cases qu'un autre écran peut changer pendant que la fiche est ouverte (Mon espace, contrat, dossier). */
const CHAMPS_FUSIONNES = [
  "team",
  "gender",
  "firstName",
  "birthName",
  "lastName",
  "birthDate",
  "birthPlace",
  "birthCountry",
  "birthDepartment",
  "nationality",
  "familySituation",
  "email",
  "phone",
  "addressLine",
  "postalCode",
  "city",
  "emergencyContact",
  "emergencyPhone",
  "bic",
  "accountHolder",
  "medicalVisitDate",
  "medicalVisitNextDue",
] as const;

const FAMILY = ["Célibataire", "Marié(e)", "Pacsé(e)", "Concubinage", "Divorcé(e)", "Veuf / veuve"];

function Section({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return (
    <fieldset className="space-y-3 border-0 p-0">
      <legend className="float-left mb-4 w-full border-b border-border px-0 pb-2.5 text-body font-semibold text-fg">
        {title}
      </legend>
      {hint && <p className="clear-both text-xs text-muted">{hint}</p>}
      <div className="clear-both grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

export function EmployeeForm({
  employee,
  establishments,
  teams,
  canSensitive,
  masked,
}: {
  employee?: EmployeeValues & { id: string };
  establishments: { id: string; name: string }[];
  teams: string[];
  canSensitive: boolean;
  masked?: { socialSecurity: string | null; iban: string | null };
}) {
  const [s, a, p] = useActionState<ActionState, FormData>(
    sansCoupure(employee ? updateEmployeeAction : createEmployeeAction),
    {
      status: "idle",
      message: null,
      fieldErrors: {},
    },
  );
  const aSubmit = useKeptSubmit(s, a);
  const [withContract, setWithContract] = useState(true);
  const fe = s.fieldErrors;
  const v = (k: keyof EmployeeValues) => (employee?.[k] ?? "") as string;
  const field = (k: keyof EmployeeValues, label: string, props: Record<string, unknown> = {}, required = false) => (
    <div>
      <Label htmlFor={`e-${k}`} required={required}>
        {label}
      </Label>
      <Input id={`e-${k}`} name={k} defaultValue={v(k)} aria-invalid={!!fe[k]} {...props} />
      {fe[k] && <p className="mt-1 text-xs text-danger">{fe[k]}</p>}
    </div>
  );
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-8">
      {employee && <input type="hidden" name="id" value={employee.id} />}
      {employee && <OpenedSince />}
      {employee && (
        <ChampsLus reponse={s} valeurs={Object.fromEntries(CHAMPS_FUSIONNES.map((k) => [k, employee[k]]))} />
      )}
      {/* Suit la liste ci-dessous : les deux repartent ensemble quand l'établissement enregistré change. */}
      {employee && <input type="hidden" name="etablissementVu" value={employee.establishmentId ?? ""} />}
      <Section title="Affectation">
        <div>
          <Label htmlFor="e-establishmentId" required>
            Établissement
          </Label>
          <Select
            key={employee?.establishmentId}
            id="e-establishmentId"
            name="establishmentId"
            defaultValue={v("establishmentId") || establishments[0]?.id}
          >
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
          {employee && establishments.length > 1 && (
            <p className="mt-1 text-xs text-muted">
              En changer vaut mutation à la date du jour (registre du personnel, accès, acomptes et saisies).
            </p>
          )}
        </div>
        <div>
          <Label htmlFor="e-team" required>
            Équipe
          </Label>
          {/* Liste fermée (audit RH R-11) : plus de faute de frappe qui crée une équipe fantôme dans le planning. */}
          <Select id="e-team" name="team" defaultValue={v("team") || ""} aria-invalid={!!fe.team} data-team-select>
            <option value="" disabled>
              Choisir l&apos;équipe
            </option>
            {[...new Set([...(v("team") ? [v("team")] : []), ...teams])].map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
          <p className="mt-1 text-xs text-muted">
            Elle suit ensuite le poste du contrat (Salle, Bar, Accueil, Cuisine).
          </p>
          {fe.team && <p className="mt-1 text-xs text-danger">{fe.team}</p>}
        </div>
      </Section>
      <Section title="Identité et situation">
        {field("firstName", "Prénom", { autoComplete: "off" }, true)}
        {field("birthName", "Nom de naissance", { autoComplete: "off" }, true)}
        {field("lastName", "Nom d'usage (si différent)", { autoComplete: "off" })}
        <div>
          <Label htmlFor="e-gender">Genre</Label>
          <Select id="e-gender" name="gender" defaultValue={v("gender")}>
            <option value="">Non renseigné</option>
            <option value="F">Femme</option>
            <option value="M">Homme</option>
            <option value="X">Autre</option>
          </Select>
        </div>
        {field("birthDate", "Date de naissance", { type: "date" })}
        <div>
          <Label htmlFor="e-birthPlace">Commune de naissance</Label>
          <AddressField
            id="e-birthPlace"
            name="birthPlace"
            kind="municipality"
            defaultValue={v("birthPlace")}
            invalid={!!fe.birthPlace}
            placeholder="Tapez la commune, ALTAIR propose"
            fill={{ department: "e-birthDepartment", country: "e-birthCountry" }}
          />
          {fe.birthPlace && <p className="mt-1 text-xs text-danger">{fe.birthPlace}</p>}
        </div>
        {field("birthDepartment", "Département de naissance (DPAE)", {
          maxLength: 3,
          placeholder: "75, 2A, 971 ; 99 si né à l'étranger",
        })}
        <div>
          <Label htmlFor="e-birthCountry">Pays de naissance</Label>
          <CountryField
            id="e-birthCountry"
            name="birthCountry"
            mode="country"
            defaultValue={v("birthCountry")}
            invalid={!!fe.birthCountry}
          />
          {fe.birthCountry && <p className="mt-1 text-xs text-danger">{fe.birthCountry}</p>}
        </div>
        {/* v0.283 : nationalité choisie dans la liste des pays (plus de saisie libre). */}
        <div>
          <Label htmlFor="e-nationality">Nationalité</Label>
          {/* 19/12 : propositions pendant la frappe (« ban » → Bangladesh), nationalité gardée au féminin. */}
          <CountryField
            id="e-nationality"
            name="nationality"
            mode="nationality"
            defaultValue={v("nationality")}
            invalid={!!fe.nationality}
          />
          {fe.nationality && <p className="mt-1 text-xs text-danger">{fe.nationality}</p>}
        </div>
        <div>
          <Label htmlFor="e-familySituation">Situation familiale</Label>
          <Select id="e-familySituation" name="familySituation" defaultValue={v("familySituation")}>
            <option value="">Non renseignée</option>
            {FAMILY.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </Select>
        </div>
        {!canSensitive && (
          <p className="text-xs text-muted sm:col-span-2">
            Autorisations de travail : réservées aux rôles direction et comptable.
          </p>
        )}
      </Section>
      {/* v0.326 : autorisations de travail (plusieurs documents, type choisi dans la liste officielle avec recherche). */}
      {canSensitive && (
        <Section title="Autorisation de travail">
          <WorkPermitsField
            errors={fe}
            initial={
              employee
                ? employeeWorkPermits({
                    workPermits: employee.workPermits,
                    workPermitType: v("workPermitType") || null,
                    workPermitNumber: v("workPermitNumber") || null,
                    workPermitExpiry: v("workPermitExpiry") || null,
                  })
                : []
            }
          />
        </Section>
      )}
      <Section title="Coordonnées">
        {field("email", "E-mail", { type: "email", autoComplete: "off" })}
        {field("phone", "Téléphone", { type: "tel", autoComplete: "off" })}
        <div className="sm:col-span-2">
          <Label htmlFor="e-addressLine">Adresse</Label>
          <AddressField
            id="e-addressLine"
            name="addressLine"
            kind="address"
            defaultValue={v("addressLine")}
            invalid={!!fe.addressLine}
            placeholder="Tapez l'adresse, ALTAIR propose et remplit code postal et ville"
            fill={{ postalCode: "e-postalCode", city: "e-city" }}
          />
          {fe.addressLine && <p className="mt-1 text-xs text-danger">{fe.addressLine}</p>}
        </div>
        {field("postalCode", "Code postal", { inputMode: "numeric" })}
        {field("city", "Ville")}
      </Section>
      <Section
        title="Données sensibles"
        hint={
          canSensitive
            ? "Chiffrées sur le serveur. Laissez vide pour ne rien changer."
            : "Réservées aux rôles direction et comptable."
        }
      >
        {canSensitive ? (
          <>
            <div>
              <Label htmlFor="e-ss">N° de sécurité sociale</Label>
              <Input
                id="e-ss"
                name="socialSecurity"
                autoComplete="off"
                data-secret
                placeholder={masked?.socialSecurity ?? "15 caractères"}
                aria-invalid={!!fe.socialSecurity}
              />
              {masked?.socialSecurity && (
                <label className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                  <input type="checkbox" name="socialSecurityClear" /> Effacer
                </label>
              )}
            </div>
            <div>
              <Label htmlFor="e-iban">IBAN</Label>
              <Input
                id="e-iban"
                name="iban"
                autoComplete="off"
                data-secret
                placeholder={masked?.iban ?? "FR76…"}
                aria-invalid={!!fe.iban}
              />
              {masked?.iban && (
                <label className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                  <input type="checkbox" name="ibanClear" /> Effacer
                </label>
              )}
            </div>
          </>
        ) : (
          <p className="text-xs text-muted sm:col-span-2">
            NIR et IBAN : {masked?.socialSecurity || masked?.iban ? "renseignés" : "non renseignés"}.
          </p>
        )}
        {field("bic", "BIC", { autoComplete: "off" })}
        {field("accountHolder", "Titulaire du compte")}
      </Section>
      <Section title="Santé et urgence">
        {canSensitive && (
          <>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="disability" defaultChecked={employee?.disability} /> Travailleur handicapé
              (RQTH)
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="reinforcedMedical" defaultChecked={employee?.reinforcedMedical} /> Suivi
              médical renforcé
            </label>
          </>
        )}
        {canSensitive ? (
          <>
            {field("medicalVisitDate", "Dernière visite médicale", { type: "date" })}
            {field("medicalVisitNextDue", "Prochaine visite médicale prévue (date saisie)", { type: "date" })}
          </>
        ) : (
          <p className="text-xs text-muted sm:col-span-2">
            Dates de visite médicale : réservées aux rôles direction et comptable.
          </p>
        )}
        {field("emergencyContact", "Contact d'urgence (nom, lien)")}
        {field("emergencyPhone", "Téléphone du contact d'urgence", { type: "tel" })}
      </Section>
      {!employee && (
        <fieldset className="space-y-3 border-0 p-0">
          <legend className="float-left mb-4 w-full border-b border-border px-0 pb-2.5 text-body font-semibold text-fg">
            Contrat de travail
          </legend>
          <label className="clear-both flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="withContract"
              checked={withContract}
              onChange={(e) => setWithContract(e.target.checked)}
            />{" "}
            Saisir le contrat maintenant
          </label>
          {withContract && <ContractFields prefix="c_" errors={fe} />}
        </fieldset>
      )}
      {/* v0.264 : champ « Notes internes » retiré à la demande du porteur ; une note existante est conservée telle quelle. */}
      <input type="hidden" name="notes" value={v("notes") ?? ""} />
      <Button type="submit" size="sm" disabled={p}>
        {p ? "Enregistrement…" : employee ? "Enregistrer la fiche" : "Créer le salarié"}
      </Button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}
