import type { ComponentProps } from "react";
import { getSecurityStatus } from "@/lib/services/account/account";
import { Alert, Badge } from "@/components/ui/primitives";
import { SettingsDisclosure } from "@/components/ui/settings-list";
import { ShieldCheck } from "lucide-react";
import { dateCompte } from "./dates-compte";
import { DisableMfa, EnrollMfa, RegenerateCodes } from "./forms";

type Security = Awaited<ReturnType<typeof getSecurityStatus>>;

/** Double authentification : activer, codes de secours, changer de téléphone. */
export function TwoFactorRow({
  st,
  forced,
  adminMfa,
  canEncrypt,
  pending,
}: {
  st: Security;
  /** Renvoyé ici parce qu'elle est obligatoire : la ligne s'ouvre seule. */
  forced: boolean;
  /** Compte administrateur ALTAIR : le code reste obligatoire. */
  adminMfa: boolean;
  canEncrypt: boolean;
  /** Activation commencée : secret et QR code à scanner. */
  pending: ComponentProps<typeof EnrollMfa>["pending"];
}) {
  return (
    <SettingsDisclosure
      icon={ShieldCheck}
      label="Double authentification"
      hint={
        st.totpEnabledAt
          ? `Active depuis le ${dateCompte(st.totpEnabledAt)}`
          : adminMfa
            ? "Obligatoire pour le compte administrateur"
            : "Inactive"
      }
      value={st.totpEnabledAt ? <Badge tone="success">Active</Badge> : <Badge tone="warning">Inactive</Badge>}
      open={forced && !st.totpEnabledAt}
      data-mfa-card
    >
      {!canEncrypt ? (
        <Alert tone="danger" title="Indisponible sur ce serveur">
          La clé de chiffrement ALTAIR_ENCRYPTION_KEY n&apos;est pas configurée. Elle est créée automatiquement au
          prochain déploiement.
        </Alert>
      ) : st.totpEnabledAt ? (
        <div className="space-y-5">
          <div>
            <p className="mb-2 text-meta font-medium text-fg">
              Codes de secours : <span className="num">{st.recoveryCodesRemaining}</span> restant
              {st.recoveryCodesRemaining > 1 ? "s" : ""} sur 10
            </p>
            <RegenerateCodes />
          </div>
          <div className="border-t border-border pt-4">
            <p className="mb-2 text-meta font-medium text-fg">
              {adminMfa ? "Changer de téléphone" : "Désactiver la double authentification"}
            </p>
            {adminMfa && (
              <p className="mb-2 text-xs text-muted">
                Le code reste obligatoire : après la désactivation, ALTAIR vous demande aussitôt de scanner un nouveau
                QR code avec le nouveau téléphone.
              </p>
            )}
            <DisableMfa />
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted">
            En plus du mot de passe, un code à 6 chiffres généré par votre téléphone sera demandé à chaque connexion.
          </p>
          <EnrollMfa pending={pending} />
        </div>
      )}
    </SettingsDisclosure>
  );
}
