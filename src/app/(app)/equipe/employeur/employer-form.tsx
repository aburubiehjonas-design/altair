"use client";
import { useActionState } from "react";
import { updateEmployerAction, type ActionState } from "./actions";
import { Alert, Button, Input, Label } from "@/components/ui/primitives";

type V = Partial<Record<"representativeName" | "representativeTitle" | "siret" | "apeCode" | "addressLine" | "postalCode" | "city" | "urssaf" | "pensionFund" | "welfareFund" | "healthInsurer" | "occupationalHealth", string | null>>;

export function EmployerForm({ establishmentId, values }: { establishmentId: string; values: V }) {
  const [s, a, p] = useActionState<ActionState, FormData>(updateEmployerAction, { status: "idle", message: null, fieldErrors: {} });
  const f = (k: keyof V, label: string, props: Record<string, unknown> = {}, required = false) => (
    <div>
      <Label htmlFor={`em-${k}`} required={required}>{label}</Label>
      <Input id={`em-${k}`} name={k} defaultValue={values[k] ?? ""} aria-invalid={!!s.fieldErrors[k]} {...props} />
      {s.fieldErrors[k] && <p className="mt-1 text-xs text-danger">{s.fieldErrors[k]}</p>}
    </div>
  );
  return (
    <form action={a} className="space-y-4">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <fieldset className="grid gap-4 rounded-lg border border-border p-4 sm:grid-cols-2">
        <legend className="px-1 text-sm font-semibold">Signataire des documents</legend>
        {f("representativeName", "Nom et prénom", { placeholder: "Ex. Prénom Nom" }, true)}
        {f("representativeTitle", "Qualité", { placeholder: "Ex. Gérant, Président" })}
      </fieldset>
      <fieldset className="grid gap-4 rounded-lg border border-border p-4 sm:grid-cols-2">
        <legend className="px-1 text-sm font-semibold">Établissement</legend>
        {f("siret", "SIRET", { inputMode: "numeric", placeholder: "14 chiffres" }, true)}
        {f("apeCode", "Code APE", { placeholder: "Ex. 5610A" })}
        <div className="sm:col-span-2">{f("addressLine", "Adresse", {}, true)}</div>
        {f("postalCode", "Code postal", { inputMode: "numeric" })}
        {f("city", "Ville")}
      </fieldset>
      <fieldset className="grid gap-4 rounded-lg border border-border p-4 sm:grid-cols-2">
        <legend className="px-1 text-sm font-semibold">Organismes (facultatif, repris dans les contrats)</legend>
        {f("urssaf", "URSSAF de rattachement")}
        {f("pensionFund", "Caisse de retraite complémentaire")}
        {f("welfareFund", "Prévoyance")}
        {f("healthInsurer", "Complémentaire santé (mutuelle)")}
        <div className="sm:col-span-2">{f("occupationalHealth", "Service de prévention et de santé au travail")}</div>
      </fieldset>
      <Button type="submit" size="sm" disabled={p}>{p ? "Enregistrement…" : "Enregistrer"}</Button>
      <div aria-live="polite">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>
    </form>
  );
}
