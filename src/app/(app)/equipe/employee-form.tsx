"use client";
import { OpenedSince } from "@/components/ui/opened-since";
import { useActionState } from "react";
import { createEmployeeAction, updateEmployeeAction, type ActionState } from "./actions";
import { Alert, Button } from "@/components/ui/primitives";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { ChampsLus } from "@/components/ui/champs-lus";
import { type WorkPermit } from "@/lib/team/work-permits";
import {
  AssignmentSection,
  ContactSection,
  ContractSection,
  HealthSection,
  IdentitySection,
  SensitiveSection,
  WorkPermitSection,
  type Masked,
} from "./employee-sections";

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
  masked?: Masked;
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
  const common = { employee, errors: s.fieldErrors, canSensitive };
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-8">
      {employee && <input type="hidden" name="id" value={employee.id} />}
      {employee && <OpenedSince />}
      {employee && (
        <ChampsLus reponse={s} valeurs={Object.fromEntries(CHAMPS_FUSIONNES.map((k) => [k, employee[k]]))} />
      )}
      {/* Suit la liste ci-dessous : les deux repartent ensemble quand l'établissement enregistré change. */}
      {employee && <input type="hidden" name="etablissementVu" value={employee.establishmentId ?? ""} />}
      <AssignmentSection {...common} establishments={establishments} teams={teams} />
      <IdentitySection {...common} />
      {canSensitive && <WorkPermitSection {...common} />}
      <ContactSection {...common} />
      <SensitiveSection {...common} masked={masked} />
      <HealthSection {...common} />
      {!employee && <ContractSection errors={s.fieldErrors} />}
      {/* v0.264 : champ « Notes internes » retiré à la demande du porteur ; une note existante est conservée telle quelle. */}
      <input type="hidden" name="notes" value={employee?.notes ?? ""} />
      <Button type="submit" size="sm" disabled={p}>
        {p ? "Enregistrement…" : employee ? "Enregistrer la fiche" : "Créer le salarié"}
      </Button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}
