import type { ReactNode } from "react";
import { SubNav } from "@/components/shell/sub-nav";
import { requirePage } from "@/lib/auth/session";

export default async function ReputationLayout({ children }: { children: ReactNode }) {
  await requirePage("reviews.view");
  return (
    <>
      <SubNav label="Sections réputation" items={[
        { href: "/reputation", label: "Avis", exact: true },
        { href: "/reputation/analyse", label: "Analyse" },
        { href: "/reputation/reponses", label: "Règles de réponse" },
        { href: "/reputation/lien", label: "Lien et QR code" },
        { href: "/reputation/actualites", label: "Actualités Google" },
        { href: "/reputation/google", label: "Google" },
      ]} />
      {children}
    </>
  );
}
