import type { Metadata } from "next";
import { AuthShell } from "@/app/inscription/shell";
import { WelcomeForm } from "./welcome-form";

export const metadata: Metadata = { title: "Bienvenue", robots: { index: false } };

export default function WelcomePage() {
  return (
    <AuthShell title="Bienvenue" subtitle="Votre planning et vos documents.">
      <WelcomeForm />
    </AuthShell>
  );
}
