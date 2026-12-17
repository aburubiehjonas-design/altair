"use client";
import { useActionState } from "react";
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
  const [s, action, pending] = useActionState(signVisitAction.bind(null, token), {
    status: "idle",
    message: null,
  } as TechState);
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
      className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs sm:p-6"
    >
      <div>
        <label htmlFor="t-name" className="mb-1.5 block text-meta font-medium text-fg/90">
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
        <legend className="text-meta font-medium text-fg/90">Activité constatée *</legend>
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-2 text-sm text-fg">
          {activities.map((a) => (
            <label key={a.code} className="flex items-center gap-2">
              <input type="radio" name="activity" value={a.code} required defaultChecked={pre.activity === a.code} />{" "}
              {a.label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-meta font-medium text-fg/90">Nuisibles concernés</legend>
        <div className="mt-1.5 grid grid-cols-1 gap-2 text-sm text-fg sm:grid-cols-2">
          {pests.map((p) => (
            <label key={p.code} className="flex items-center gap-2">
              <input type="checkbox" name="pests" value={p.code} defaultChecked={pre.pests.includes(p.code)} />{" "}
              {p.label}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor="t-f" className="mb-1.5 block text-meta font-medium text-fg/90">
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
        <label htmlFor="t-a" className="mb-1.5 block text-meta font-medium text-fg/90">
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
        <label htmlFor="t-r" className="mb-1.5 block text-meta font-medium text-fg/90">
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
        <label htmlFor="t-p" className="mb-1.5 block text-meta font-medium text-fg/90">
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
