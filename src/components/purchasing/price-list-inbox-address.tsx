import { CopyButton } from "@/components/ui/copy-button";

/** Adresse de réception des mercuriales, à copier et à donner aux fournisseurs (v0.689 provisoire). */
export function PriceListInboxAddress({ address, label }: { address: string | null; label?: string }) {
  if (!address)
    return (
      <p className="text-sm text-muted">
        Adresse indisponible : la boîte Gmail d&apos;ALTAIR n&apos;est pas reliée (Réglages › Connexions, Gmail
        d&apos;envoi).
      </p>
    );
  return (
    <div className="flex flex-wrap items-center gap-2" data-mercuriale-adresse>
      {label && <span className="text-xs font-semibold text-muted">{label}</span>}
      <code className="min-w-0 break-all rounded-lg bg-surface-2 px-2 py-1 text-sm">{address}</code>
      <CopyButton text={address} label="Copier l'adresse" />
    </div>
  );
}
