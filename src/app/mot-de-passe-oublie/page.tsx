import type { Metadata } from "next";
import { AuthShell } from "@/app/inscription/shell";
import { ConnexionAide } from "@/components/help/connexion-aide";
import { ForgotForm } from "./forgot-form";

export const metadata: Metadata = { title: "Mot de passe oublié", robots: { index: false } };

export default function ForgotPage() {
  return (
    <AuthShell title="Mot de passe oublié">
      <ForgotForm />
      <ConnexionAide />
    </AuthShell>
  );
}
