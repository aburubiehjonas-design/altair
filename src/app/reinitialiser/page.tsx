import type { Metadata } from "next";
import { AuthShell } from "@/app/inscription/shell";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Nouveau mot de passe", robots: { index: false } };

export default function ResetPage() {
  return (
    <AuthShell title="Nouveau mot de passe">
      <ResetForm />
    </AuthShell>
  );
}
