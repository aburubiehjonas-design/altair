import type { Metadata } from "next";
import { personneConnectee } from "@/lib/auth/connecte";
import { AuthShell } from "@/app/inscription/shell";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Nouveau mot de passe", robots: { index: false } };

export default async function ResetPage() {
  return (
    <AuthShell title="Nouveau mot de passe">
      <ResetForm connecte={await personneConnectee()} />
    </AuthShell>
  );
}
