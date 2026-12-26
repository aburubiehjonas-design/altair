import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";

/**
 * Que faire quand un transfert de stock empêche une suppression (audit 360° C07-004). Les transferts annulés ne bloquent plus :
 * il suffit d'annuler ceux qui restent. La page des transferts n'est ouverte qu'à la centrale d'achat.
 */
export function TransferBlockerHelp({ central }: { central: boolean }) {
  return (
    <p className="mt-2" data-transfer-help>
      {central ? (
        <>
          <LienIci href="/stocks/transferts" className="font-semibold underline">
            Annulez ces transferts
          </LienIci>
          , puis revenez ici.
        </>
      ) : (
        <>
          Demandez leur annulation à l&apos;équipe ALTAIR depuis la page{" "}
          <Link href="/aide" className="font-semibold underline">
            Aide
          </Link>
          , puis revenez ici.
        </>
      )}
    </p>
  );
}
