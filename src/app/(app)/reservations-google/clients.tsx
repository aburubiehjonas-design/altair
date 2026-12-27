/** Réservations : clients gardés et moyens de leur écrire. */
import Link from "next/link";
import { LienIci } from "@/components/ui/lien-ici";
import type { bookingClients } from "@/lib/services/reservations/reservations-google";
import { pluriel } from "@/lib/format/pluriel";
import { Card } from "@/components/ui/primitives";
import { small } from "./commun";

/** Clients qui ont réservé, puis les liens pour leur écrire. */
export function Clients({
  clients,
  est,
  canWrite,
  canWhatsapp,
}: {
  clients: Awaited<ReturnType<typeof bookingClients>>;
  est: { id: string };
  /** Peut préparer une newsletter. */ canWrite: boolean;
  /** Peut ouvrir la page WhatsApp. */ canWhatsapp: boolean;
}) {
  return (
    <Card data-clients>
      {clients ? (
        <>
          <p className="text-sm">
            <b className="num">{pluriel(clients.total, "client")}</b> {clients.total >= 2 ? "ont" : "a"} réservé, dont{" "}
            <b className="num">{pluriel(clients.recent, "nouveau", "nouveaux")}</b> ces 30 derniers jours.
          </p>
          <p className="mt-1 text-xs text-muted">
            Nom, téléphone, e-mail et historique sont gardés à chaque réservation. Les nouvelles ne partent qu&apos;aux
            clients qui ont coché la case.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link href="/clients" className={small}>
              Voir les clients
            </Link>
            {canWrite && (
              <Link href={`/marketing/nouvelle?e=${est.id}`} className={small}>
                Newsletter
              </Link>
            )}
            {canWhatsapp && (
              <LienIci href="/whatsapp" className={small}>
                WhatsApp
              </LienIci>
            )}
          </div>
        </>
      ) : (
        <p className="text-sm text-muted">Donnée manquante : demandez le droit de voir les clients.</p>
      )}
    </Card>
  );
}
