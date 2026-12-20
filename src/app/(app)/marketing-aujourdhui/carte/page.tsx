import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { canStampCards } from "@/lib/services/marketing/loyalty-cards";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, Input, Label, PageHeader } from "@/components/ui/primitives";
import { QrScanner } from "@/components/scan/qr-scanner";
import { openLoyaltyCardAction } from "./actions";

export const metadata: Metadata = { title: "Scanner une carte" };

/**
 * Marketing › Aujourd'hui › Scanner une carte (v0.650.3, demande de Jonas du 20/12) : dans l'application MARKETING, le
 * salarié qui a l'accès « Marketing » scanne la carte de fidélité du client pour la tamponner ou remettre la récompense.
 * Avant, le scan n'existait que dans Clients › Fidélité, réservé à l'accès « Clients ».
 */
export default async function ScanLoyaltyCardPage() {
  const s = await requirePage();
  const can = canStampCards(s.ctx);
  return (
    <>
      <PageHeader eyebrow="Marketing" title="Scanner une carte" description="Carte de fidélité d'un client." />
      {can ? (
        <Card className="max-w-md" data-scan-card>
          <ActionForm
            action={openLoyaltyCardAction}
            submit="Ouvrir la carte"
            className="space-y-3"
            buttonClass="inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-border bg-surface px-4 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2"
          >
            <QrScanner kind="carte" inputId="m-card" label="Scanner la carte" />
            <Label htmlFor="m-card">Ou tapez son numéro</Label>
            <Input id="m-card" name="code" required autoComplete="off" placeholder="K7QD-M2XP-9A" />
            <p className="text-xs text-muted">
              La carte s&apos;ouvre : vous ajoutez un tampon ou remettez la récompense.
            </p>
          </ActionForm>
        </Card>
      ) : (
        <Alert tone="info" title="Votre accès ne permet pas de tamponner les cartes">
          Un responsable peut vous donner l&apos;accès Marketing depuis votre fiche salarié.
        </Alert>
      )}
    </>
  );
}
