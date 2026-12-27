/** Fiche client : ses demandes de groupe (anniversaire, privatisation…), absentes de l'historique des réservations. */
import Link from "next/link";
import { groupStageLabel, leadHref } from "@/lib/commercial/rules";
import { pluriel } from "@/lib/format/pluriel";
import { eventKindLabel } from "@/lib/quotes/rules";
import type { CustomerLead } from "@/lib/services/marketing/lead-clients";
import { Badge, Card } from "@/components/ui/primitives";
import { fmt } from "./commun";

export function Groupes({ leads, open }: { leads: CustomerLead[]; /** Peut ouvrir la page Groupes. */ open: boolean }) {
  const several = new Set(leads.map((l) => l.establishmentId)).size > 1;
  return (
    <Card data-customer-leads={leads.length}>
      <h2 className="mb-2 text-lead font-semibold text-fg">
        Demandes de groupe <span className="text-sm font-normal text-muted">({leads.length})</span>
      </h2>
      <ul className="divide-y divide-border">
        {leads.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
            <span>
              {eventKindLabel(l.eventKind)}
              {l.guests ? `, ${pluriel(l.guests, "personne")}` : ""}
              {l.eventDate ? `, ${fmt(l.eventDate)}` : ""}
              {several ? ` · ${l.establishment}` : ""}
            </span>
            <Badge tone={l.stage === "gagne" ? "success" : l.stage === "nouveau" ? "accent" : "neutral"}>
              {groupStageLabel(l.stage)}
            </Badge>
            {open && l.shown && (
              <Link
                href={leadHref(l.establishmentId, l.id)}
                className="inline-flex min-h-11 items-center text-accent underline lg:min-h-0"
              >
                Voir la demande
              </Link>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
