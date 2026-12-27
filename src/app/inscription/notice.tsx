import type { ReactNode } from "react";

/** Message court au-dessus d'un formulaire de compte (lien expiré, mot de passe enregistré…). */
export function AuthNotice({ tone, children }: { tone: "success" | "warning" | "danger"; children: ReactNode }) {
  const c = {
    success: "border-success/25 bg-success/8 text-success",
    warning: "border-warning/25 bg-warning/8 text-warning",
    danger: "border-danger/25 bg-danger/8 text-danger",
  }[tone];
  return (
    <p role={tone === "danger" ? "alert" : "status"} className={`mb-5 rounded-lg border px-3 py-2.5 text-sm ${c}`}>
      {children}
    </p>
  );
}
