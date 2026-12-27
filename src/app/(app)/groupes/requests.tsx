import Link from "next/link";
import { StagedRows } from "@/components/ui/staged-rows";
import { Mail, Phone } from "lucide-react";
import type { ReactNode } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { PresDeLecran } from "@/components/ui/pres-de-lecran";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { groupStageLabel, LEAD_SOURCES, OPEN_STAGES, type LeadStage } from "@/lib/commercial/rules";
import { pluriel } from "@/lib/format/pluriel";
import { eventKindLabel } from "@/lib/quotes/rules";
import { formatPhone } from "@/lib/reservations/rules";
import type { LeadItem } from "@/lib/services/marketing/commercial";
import type { KnownClient } from "@/lib/services/marketing/lead-clients";
import { leadStageAction } from "./actions";
import { dateFr, premierDuMois } from "@/lib/format/premier-du-mois";

const small =
  "inline-flex min-h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 lg:min-h-9";
/** Formats préparés une fois : un par ligne coûtait 50 ms sur 500 demandes (C10-066). */
const DAY = dateFr({
  timeZone: "UTC",
  weekday: "short",
  day: "numeric",
  month: "long",
  year: "numeric",
});
const RECEIVED = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
});
/** Demandes affichées tout de suite avec leurs boutons ; les suivantes les reçoivent en approchant de l'écran. */
const PREMIERES = 8;
const day = (iso: string) => premierDuMois(DAY.format(new Date(`${iso}T12:00:00Z`)));
const received = (d: Date) => premierDuMois(RECEIVED.format(d));

const TONE: Record<LeadStage, "accent" | "info" | "success" | "neutral"> = {
  nouveau: "accent",
  contacte: "info",
  devis: "info",
  negociation: "info",
  gagne: "success",
  perdu: "neutral",
};
/** Suites proposées selon l'étape : une demande classée peut toujours être remise en cours. */
const NEXT: Record<"nouveau" | "ouverte" | "classee", { stage: LeadStage; label: string }[]> = {
  nouveau: [
    { stage: "contacte", label: "Client recontacté" },
    { stage: "gagne", label: "Groupe accepté" },
    { stage: "perdu", label: "Sans suite" },
  ],
  ouverte: [
    { stage: "gagne", label: "Groupe accepté" },
    { stage: "perdu", label: "Sans suite" },
  ],
  classee: [{ stage: "contacte", label: "Remettre en cours" }],
};

const ContactLink = ({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) => (
  <a href={href} className="inline-flex min-h-11 items-center gap-2 break-all text-accent underline lg:min-h-9">
    {icon}
    {children}
  </a>
);

/** Client déjà connu : l'allergie d'abord, puis sa fiche. */
function Known({ k }: { k: KnownClient }) {
  return (
    <>
      {k.file?.allergies && (
        <p className="font-semibold text-danger" data-lead-allergies>
          Allergies : {k.file.allergies}
        </p>
      )}
      {k.allergyHidden && (
        <p className="font-semibold text-danger" data-lead-allergy-hidden>
          Une allergie est notée pour ce contact : demandez-la au client ou au responsable.
        </p>
      )}
      {k.file && (
        <p data-lead-client>
          Client connu :{" "}
          <Link href={`/clients/${k.file.id}`} className="font-semibold text-accent underline">
            {k.file.name}
          </Link>
          {k.file.vip ? ", VIP" : ""}
          {k.file.visits ? `, ${pluriel(k.file.visits, "visite")}` : ""}.
        </p>
      )}
    </>
  );
}

/** Demandes de groupe reçues par la page de réservation : qui appeler, pour quand, combien, et le message du client. */
export function GroupRequests({
  leads,
  manage,
  today,
  book,
  closed,
  taken,
  known,
  focus,
}: {
  leads: LeadItem[];
  manage: boolean;
  today: string;
  /** Restaurant, pour qui peut noter une réservation. */ book: { est: string } | null;
  /** Jours demandés où le restaurant est fermé (HACCP, réservation en ligne, Google). */ closed: ReadonlySet<string>;
  /** Ce qui est déjà pris chaque jour demandé, en clair ; vide : rien. */ taken: ReadonlyMap<string, string>;
  /** Clients déjà connus, par demande. */ known: ReadonlyMap<string, KnownClient>;
  focus: string | null;
}) {
  const fresh = leads.filter((l) => l.stage === "nouveau").length;
  return (
    <Card className="mb-6 !p-0" data-group-requests={leads.length}>
      <div className="border-b border-border px-5 py-3">
        <CardTitle hint="Rappelez le client ou écrivez-lui : ALTAIR ne lui répond pas à votre place.">
          Demandes de clients{fresh ? ` · ${pluriel(fresh, "nouvelle")}` : ""}
        </CardTitle>
      </div>
      {!leads.length ? (
        <p className="px-5 py-4 text-sm text-muted">Aucune demande en cours.</p>
      ) : (
        <ul className="divide-y divide-border">
          <StagedRows
            first={PREMIERES}
            rows={leads.map((l, i) => {
              const open = OPEN_STAGES.includes(l.stage);
              const source = LEAD_SOURCES.find((s) => s.code === l.source)?.label;
              return (
                <li
                  key={l.id}
                  id={`demande-${l.id}`}
                  // Demandes loin de l'écran : pas mises en page (chantier 10, tour 45).
                  className={`scroll-mt-24 space-y-2 [contain-intrinsic-size:auto_15rem] [content-visibility:auto] px-5 py-4 text-sm ${focus === l.id ? "bg-accent-soft" : ""}`}
                  data-lead={l.id}
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-semibold">
                      {l.contactName}
                      {l.company ? ` · ${l.company}` : ""}
                    </span>
                    <Badge tone={TONE[l.stage]}>{groupStageLabel(l.stage)}</Badge>
                  </div>
                  <p>
                    {eventKindLabel(l.eventKind)} ·{" "}
                    {l.guests ? pluriel(l.guests, "personne") : "nombre de personnes non précisé"} ·{" "}
                    {l.eventDate ? day(l.eventDate) : "date non précisée"}
                  </p>
                  {l.eventDate && l.stage !== "perdu" && closed.has(l.eventDate) && (
                    <p className="font-medium text-warning" data-lead-closed>
                      Le restaurant est noté fermé ce jour-là.
                    </p>
                  )}
                  {open && l.eventDate && taken.get(l.eventDate) && (
                    <p data-lead-taken>Déjà ce jour-là : {taken.get(l.eventDate)}.</p>
                  )}
                  {/* Restée ouverte après son jour, elle se lisait comme une demande à venir (C04-308). */}
                  {open && l.eventDate && l.eventDate < today && (
                    <p className="font-medium text-warning" data-lead-past>
                      La date demandée est passée : classez cette demande.
                    </p>
                  )}
                  {known.has(l.id) && <Known k={known.get(l.id)!} />}
                  <div className="flex flex-wrap gap-x-5">
                    {l.phone && (
                      <ContactLink
                        href={`tel:${l.phone.replace(/\(0\)/, "").replace(/[^\d+]/g, "")}`}
                        icon={<Phone className="h-4 w-4 shrink-0" aria-hidden />}
                      >
                        {formatPhone(l.phone)}
                      </ContactLink>
                    )}
                    {l.email && (
                      <ContactLink href={`mailto:${l.email}`} icon={<Mail className="h-4 w-4 shrink-0" aria-hidden />}>
                        {l.email}
                      </ContactLink>
                    )}
                  </div>
                  {l.notes && <p className="whitespace-pre-line break-words text-muted">{l.notes}</p>}
                  <p className="text-xs text-muted">
                    Reçue le {received(l.createdAt)}
                    {source ? ` · ${source}` : ""}
                  </p>
                  {l.stage === "gagne" && l.noted && (
                    <p className="text-xs text-muted" data-lead-noted>
                      Notée dans vos réservations.
                    </p>
                  )}
                  {/* Acceptée, elle n'occupait aucune place : la page en ligne vendait toujours la salle (C04-289). */}
                  {book && l.stage === "gagne" && !l.noted && l.eventDate && l.eventDate >= today && (
                    <p data-lead-book>
                      {l.cancelled
                        ? "Sa réservation a été annulée."
                        : "Elle n'occupe encore aucune place dans vos réservations."}{" "}
                      <Link
                        href={`/reservations-google?e=${book.est}&demande=${l.id}#ajouter`}
                        className="font-semibold text-accent underline"
                      >
                        {l.cancelled ? "La noter de nouveau" : "Noter la réservation"}
                      </Link>
                    </p>
                  )}
                  {manage && (
                    // 500 demandes = 1 200 formulaires montés d'un coup à l'ouverture (C10-103).
                    <PresDeLecran
                      deja={i < PREMIERES || focus === l.id}
                      className={l.stage === "nouveau" ? "h-24 sm:h-11 lg:h-9" : "h-11 lg:h-9"}
                    >
                      <div className="flex flex-wrap gap-2">
                        {NEXT[l.stage === "nouveau" ? "nouveau" : open ? "ouverte" : "classee"].map((n) => (
                          <ActionForm
                            key={n.stage}
                            action={leadStageAction}
                            hidden={{ id: l.id, stage: n.stage }}
                            submit={n.label}
                            pending="…"
                            buttonClass={small}
                            className="space-y-0"
                          />
                        ))}
                      </div>
                    </PresDeLecran>
                  )}
                </li>
              );
            })}
          />
        </ul>
      )}
    </Card>
  );
}
