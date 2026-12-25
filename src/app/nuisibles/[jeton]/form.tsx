"use client";
import { useState } from "react";
import { useEnvoiGarde } from "@/lib/react/use-envoi-garde";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { avecDelai, sansCoupure } from "@/lib/web/coupure-reseau";
import { SignaturePad } from "@/components/ui/signature-pad";
import { signVisitAction, type TechState } from "./actions";

type Pre = {
  technicianName: string | null;
  activity: string | null;
  pests: string[];
  findings: string | null;
  actions: string | null;
  recommendations: string | null;
  products: string | null;
};
/** Choix à toucher avec le doigt (44 px), comme dans les autres saisies HACCP. */
const choice =
  "flex min-h-11 cursor-pointer items-center gap-2 rounded-btn border border-border px-3 py-1.5 leading-tight touch-manipulation has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:checked]:font-medium";
const field = "w-full rounded-btn border border-border px-3 py-2 text-base text-fg";

export function TechnicianForm({
  token,
  pre,
  pests,
  activities,
}: {
  token: string;
  pre: Pre;
  pests: readonly { code: string; label: string }[];
  activities: readonly { code: string; label: string }[];
}) {
  // C01-020 : au sous-sol, une coupure ou un refus faisait perdre le constat et la signature. Même saisie renvoyée après une
  // réponse perdue : le passage est déjà signé, le serveur le confirme au lieu de dire « lien plus valable ».
  const [s, action, pending] = useEnvoiGarde(
    // C01-040 : Wi-Fi sans Internet, le bouton restait sur « Enregistrement… » sans rien dire. Passé 20 s, le message s'affiche.
    sansCoupure((p: TechState, f: FormData) => avecDelai(signVisitAction(token, p, f), 20_000), { uneFois: true }),
    { status: "idle", message: null } as TechState,
  );
  const submit = useKeptSubmit(s, action);
  const [activity, setActivity] = useState(pre.activity);
  if (s.status === "success")
    return (
      <p
        className="rounded-tile border border-success/25 bg-success/8 px-4 py-3 text-sm font-semibold text-success"
        role="status"
      >
        {s.message}
      </p>
    );
  return (
    <form
      action={action}
      onSubmit={submit}
      className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs sm:p-6"
    >
      <div>
        <label htmlFor="t-name" className="mb-1.5 block text-meta font-medium text-fg">
          Votre nom *
        </label>
        <input
          id="t-name"
          name="technicianName"
          required
          maxLength={120}
          defaultValue={pre.technicianName ?? ""}
          className={field}
        />
      </div>
      <fieldset>
        <legend className="text-meta font-medium text-fg">Activité constatée *</legend>
        <div className="mt-1.5 grid gap-2 text-sm text-fg sm:grid-cols-3">
          {activities.map((a) => (
            <label key={a.code} className={choice}>
              <input
                type="radio"
                name="activity"
                value={a.code}
                required
                defaultChecked={pre.activity === a.code}
                onChange={() => setActivity(a.code)}
              />
              {a.label}
            </label>
          ))}
        </div>
      </fieldset>
      {/* « Aucune activité » : la liste se replie et ne part pas, un nuisible coché par erreur ne contredit plus le constat. */}
      <fieldset hidden={activity === "aucune"} disabled={activity === "aucune"}>
        <legend className="text-meta font-medium text-fg">Nuisibles concernés</legend>
        <div className="mt-1.5 grid grid-cols-2 gap-2 text-sm text-fg">
          {pests.map((p) => (
            <label key={p.code} className={choice}>
              <input type="checkbox" name="pests" value={p.code} defaultChecked={pre.pests.includes(p.code)} />
              {p.label}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor="t-f" className="mb-1.5 block text-meta font-medium text-fg">
          Constat (postes contrôlés, consommations, traces)
        </label>
        <textarea
          id="t-f"
          name="findings"
          rows={3}
          maxLength={2000}
          defaultValue={pre.findings ?? ""}
          className={field}
        />
      </div>
      <div>
        <label htmlFor="t-a" className="mb-1.5 block text-meta font-medium text-fg">
          Mesures prises
        </label>
        <textarea
          id="t-a"
          name="actions"
          rows={2}
          maxLength={2000}
          defaultValue={pre.actions ?? ""}
          className={field}
        />
      </div>
      <div>
        <label htmlFor="t-r" className="mb-1.5 block text-meta font-medium text-fg">
          Recommandations au restaurant
        </label>
        <textarea
          id="t-r"
          name="recommendations"
          rows={2}
          maxLength={2000}
          defaultValue={pre.recommendations ?? ""}
          className={field}
        />
      </div>
      <div>
        <label htmlFor="t-p" className="mb-1.5 block text-meta font-medium text-fg">
          Produits utilisés (nom, n° d&apos;AMM)
        </label>
        <input id="t-p" name="products" maxLength={1000} defaultValue={pre.products ?? ""} className={field} />
      </div>
      <SignaturePad name="signature" label="Votre signature" />
      {s.status === "error" && (
        <p className="text-sm text-danger" role="alert">
          {s.message}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="h-12 w-full rounded-xl bg-accent text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
      >
        {pending ? "Enregistrement…" : "Valider et signer"}
      </button>
    </form>
  );
}
