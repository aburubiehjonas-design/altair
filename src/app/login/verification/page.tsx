import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/app/inscription/shell";
import { readMfaToken } from "@/lib/auth/session";
import { MfaForm } from "./mfa-form";

export const metadata: Metadata = { title: "Vérification" };

export default async function VerificationPage() {
  // Double authentification retirée (DEC-2FA-OFF) sauf pour le compte administrateur de la plateforme (ADR-2FA-ADMIN) :
  // cette étape n'existe que si la connexion a ouvert un défi (le service vérifie le compte à la saisie du code).
  if (!(await readMfaToken())) redirect("/login");
  return (
    <AuthShell title="Vérification">
      <MfaForm />
      <p className="mt-6 text-center text-xs text-muted">
        Téléphone perdu ? Utilisez un code de secours (ABCDE-FGHJK), valable une fois.
      </p>
    </AuthShell>
  );
}
