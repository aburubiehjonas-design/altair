import type { Metadata } from "next";
import { AuthShell } from "../shell";
import { ResendForm } from "./resend-form";

export const metadata: Metadata = { title: "Nouveau lien de confirmation", robots: { index: false } };

export default function ResendPage() {
  return (
    <AuthShell subtitle="Recevoir un nouveau lien de confirmation">
      <ResendForm />
    </AuthShell>
  );
}
