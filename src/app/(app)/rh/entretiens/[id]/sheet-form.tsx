"use client";
import { OpenedSince } from "@/components/ui/opened-since";
import { useActionState } from "react";
import { SignaturePad } from "@/components/ui/signature-pad";
import { Alert, buttonClass } from "@/components/ui/primitives";
import { IDLE } from "@/components/ui/action-form";
import { interviewSheetAction } from "../actions";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useKeptSubmit } from "@/components/ui/kept-submit";

export interface SheetValues {
  competences: string;
  career: string;
  trainingWishes: string;
  evolutionWishes: string;
  employeeComment: string;
  summary: string;
  checks: { cpf?: boolean; formation?: boolean; certification?: boolean; progression?: boolean };
}

const area = "mt-1 w-full rounded-btn border border-border bg-white px-3 py-2 text-sm text-fg";

/** Les 5 points de l'entretien (L6315-1), un mot par point, puis les deux signatures sur le même écran (tablette ou ordinateur). */
const POINTS: {
  name: keyof Omit<SheetValues, "checks" | "employeeComment" | "summary">;
  title: string;
  hint: string;
}[] = [
  { name: "competences", title: "1. Compétences", hint: "Ce qu'il sait faire, ce qu'il a appris." },
  { name: "career", title: "2. Parcours", hint: "Poste, évolution depuis l'embauche." },
  { name: "trainingWishes", title: "3. Formations utiles", hint: "Ex. : hygiène, vins, management." },
  { name: "evolutionWishes", title: "4. Souhaits d'évolution", hint: "Poste visé, reconversion, VAE… ou « aucun »." },
];

export function SheetForm({
  id,
  kind,
  values,
  employeeName,
  reviewerName,
}: {
  id: string;
  kind: string;
  values: SheetValues;
  employeeName: string;
  reviewerName: string;
}) {
  const [s, action, pending] = useActionState(sansCoupure(interviewSheetAction), IDLE);
  // Une signature oubliée renvoie une erreur : les textes déjà saisis doivent rester à l'écran.
  const submit = useKeptSubmit(s, action);
  return (
    <form action={action} onSubmit={submit} className="space-y-5" data-review-sheet>
      <input type="hidden" name="id" value={id} />
      <OpenedSince />
      {POINTS.map((p) => (
        <label key={p.name} className="block">
          <span className="text-sm font-semibold">{p.title}</span>
          <span className="block text-xs text-muted">{p.hint}</span>
          <textarea name={p.name} rows={3} defaultValue={values[p.name]} className={area} />
        </label>
      ))}
      <div>
        <p className="text-sm font-semibold">5. CPF</p>
        <label className="mt-1 flex items-center gap-2 text-sm">
          <input type="checkbox" name="cpf" defaultChecked={!!values.checks.cpf} />
          <span>Salarié informé : CPF, abondements, conseil en évolution (CEP)</span>
        </label>
      </div>
      {kind === "etat_des_lieux" && (
        <fieldset className="rounded-xl border border-border p-3">
          <legend className="px-1 text-sm font-semibold">Sur les 8 dernières années</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="formation" defaultChecked={!!values.checks.formation} /> Au moins une formation
            non obligatoire
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="certification" defaultChecked={!!values.checks.certification} /> Une
            certification (formation ou VAE)
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="progression" defaultChecked={!!values.checks.progression} /> Une progression de
            salaire ou de poste
          </label>
        </fieldset>
      )}
      <label className="block">
        <span className="text-sm font-semibold">
          Commentaire du salarié <span className="font-normal text-muted">(facultatif)</span>
        </span>
        <textarea name="employeeComment" rows={2} defaultValue={values.employeeComment} className={area} />
      </label>
      <input type="hidden" name="summary" value={values.summary} />

      <div className="grid gap-4 rounded-tile border border-border bg-surface-2/50 p-4 md:grid-cols-2">
        <SignaturePad name="employeeSignature" label={`Le salarié : ${employeeName}`} />
        <SignaturePad name="reviewerSignature" label={`Pour l'employeur : ${reviewerName}`} />
        <p className="text-xs text-muted md:col-span-2">Signée = rangée seule dans le dossier du salarié.</p>
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="submit" name="intent" value="sign" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Enregistrement…" : "Signer"}
        </button>
        <button type="submit" name="intent" value="save" disabled={pending} className={buttonClass("secondary")}>
          Finir plus tard
        </button>
      </div>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}
