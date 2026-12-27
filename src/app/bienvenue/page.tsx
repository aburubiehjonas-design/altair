import type { Metadata } from "next";
import { personneConnectee } from "@/lib/auth/connecte";
import { AuthShell } from "@/app/inscription/shell";
import { WelcomeForm } from "./welcome-form";

export const metadata: Metadata = { title: "Bienvenue", robots: { index: false } };

export default async function WelcomePage() {
  return (
    <AuthShell title="Bienvenue" subtitle="Votre accès à ALTAIR.">
      <WelcomeForm connecte={await personneConnectee()} />
    </AuthShell>
  );
}
