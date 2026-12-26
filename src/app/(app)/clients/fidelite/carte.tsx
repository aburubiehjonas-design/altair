/** Programme de fidélité : la carte du client. */
import { ActionForm } from "@/components/ui/action-form";
import { Card, Input, Label } from "@/components/ui/primitives";
import { openCardAction, signupLinkAction } from "../actions";
import { QrScanner } from "@/components/scan/qr-scanner";
import { btn } from "./commun";

/** QR d'inscription à afficher, et tampon d'une carte. */
export function CarteDuClient({
  establishmentId,
  active,
  signup,
  qr,
  wallets,
  manage,
}: {
  establishmentId: string;
  /** Programme en marche ; en pause, le QR n'inscrit personne. */ active: boolean;
  /** Adresse d'inscription ; null tant que le QR n'est pas créé. */ signup: string | null;
  /** QR de cette adresse (SVG). */ qr: string | null;
  /** Wallets reliés. */ wallets: unknown[];
  manage: boolean;
}) {
  return (
    <Card data-card-signup>
      <h2 className="mb-1 text-lead font-semibold text-fg">Carte de fidélité</h2>
      {qr && signup ? (
        <>
          <p className="mb-2 text-sm text-muted">
            {active
              ? "À afficher au comptoir : le client scanne, s'inscrit et reçoit sa carte sur son téléphone."
              : "Programme en pause : ce QR n'inscrit personne pour le moment. Il reprendra avec le programme, inutile de le réimprimer."}
          </p>
          <div
            className="mx-auto w-48 [&_svg]:h-auto [&_svg]:w-full"
            role="img"
            aria-label="QR code d'inscription"
            dangerouslySetInnerHTML={{ __html: qr }}
          />
          <a href={signup} className="mt-2 block break-all text-center text-xs text-accent hover:underline">
            {signup}
          </a>
        </>
      ) : manage ? (
        <ActionForm
          action={signupLinkAction}
          hidden={{ establishmentId: establishmentId }}
          submit="Créer le QR d'inscription"
          buttonClass={`${btn} w-full bg-accent text-white shadow-accent hover:bg-accent-strong`}
        />
      ) : (
        <p className="text-sm text-muted">Un responsable peut créer le QR d&apos;inscription.</p>
      )}
      {manage && (
        <ActionForm
          action={openCardAction}
          submit="Ouvrir la carte"
          className="mt-4 space-y-2 border-t border-border pt-3"
          buttonClass={`${btn} w-full border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
        >
          <Label htmlFor="l-card">Tamponner une carte</Label>
          <QrScanner kind="carte" inputId="l-card" label="Scanner une carte" />
          <Input id="l-card" name="code" required autoComplete="off" placeholder="K7QD-M2XP-9A" />
          <p className="text-xs text-muted">
            Scannez le QR de la carte du client avec ce téléphone ou cette tablette, ou tapez son numéro.
          </p>
        </ActionForm>
      )}
      <p className="mt-3 text-xs text-muted" data-wallets>
        {wallets.length
          ? `Ajout possible dans ${wallets.join(" et ")}.`
          : "Apple Wallet et Google Wallet : bientôt (identifiants à relier)."}
      </p>
    </Card>
  );
}
