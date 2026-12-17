import type { Metadata } from "next";
import { AuthShell } from "../shell";
import { ConfirmBox } from "./confirm-box";

export const metadata: Metadata = { title: "Confirmer mon adresse e-mail", robots: { index: false } };

export default function ConfirmPage() {
  return (
    <AuthShell subtitle="Confirmer mon adresse e-mail">
      <ConfirmBox />
    </AuthShell>
  );
}
