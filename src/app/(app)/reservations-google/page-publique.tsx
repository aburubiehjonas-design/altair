/** Réservations, étape 1 : services, réglages et adresse de la page de réservation en ligne. */
import { DansLeVolet } from "@/components/ui/dans-le-volet";
import Link from "next/link";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import type { upcomingExceptions } from "@/lib/services/reservations/reservations-services";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, Input, Label } from "@/components/ui/primitives";
import { CopyButton } from "@/components/ui/copy-button";
import type { LinkPlacement } from "@/lib/reservations/channels";
import { JOURS } from "@/lib/ialtair/periode-commun";
import { onlineDeadEnd, serviceWhen } from "@/lib/reservations/rules";
import { ServiceForm } from "./service-form";
import type { googleListingInfo } from "@/lib/services/marketing/seo";
import type { ClosedElsewhere } from "@/lib/services/reservations/reservations-fermetures";
import { closedStatus } from "@/lib/seo/opening-ld";
import { ClosedDays } from "./closed-days";
import { openPageAction, servicesAction } from "./actions";
import type { Reglages as ReglagesPage, Services } from "./commun";

/** Liens « Réserver » suivis à coller hors d'ALTAIR ; Google et la newsletter ont déjà le leur (C04-270). */
const LIENS = [
  { code: "instagram", nom: "Instagram", ou: "Modifier le profil, puis Liens." },
  { code: "facebook", nom: "Facebook", ou: "Bouton de la page, ou dans une publication." },
  { code: "site", nom: "Site", ou: "Derrière le bouton « Réserver » de votre site." },
] as const satisfies readonly { code: LinkPlacement; nom: string; ou: string }[];

/** La carte entière : ce qui manque, les services, les réglages, les fermetures et l'adresse. */
export function PagePublique({
  est,
  today,
  services,
  online,
  exceptions,
  listing,
  elsewhere,
  stillOpen,
  closedWeekdays,
  pageCut,
  pageUrl,
  canSettings,
  canManage,
  canGroups,
  canGoogle,
}: {
  est: { id: string };
  today: string;
  services: Services;
  online: ReglagesPage;
  exceptions: Awaited<ReturnType<typeof upcomingExceptions>>;
  listing: Awaited<ReturnType<typeof googleListingInfo>>;
  /** Fermé sur Google ou dans HACCP, mais encore réservable. */ elsewhere: ClosedElsewhere[];
  /** Fermé ici, annoncé ouvert par Google. */ stillOpen: { from: string; to: string }[];
  /** Fermés chaque semaine dans HACCP, encore réservables (1 = lundi). */ closedWeekdays: number[];
  /** Ouverte dans les réglages, mais coupée pour les clients. */ pageCut: boolean;
  pageUrl: string | null;
  canSettings: boolean;
  canManage: boolean;
  /** Peut accepter les demandes de groupe. */ canGroups: boolean;
  /** Peut ouvrir Référencement. */ canGoogle: boolean;
}) {
  const impasse = services.length ? onlineDeadEnd(services, online.maxCovers) : null;
  return (
    <Card data-booking-page>
      {pageCut && (
        <div className="mb-3" data-page-cut>
          <Alert tone="warning" title="Page coupée : vos clients ne peuvent pas réserver en ligne.">
            La personne qui l&apos;avait ouverte n&apos;a plus l&apos;accès nécessaire.{" "}
            {canSettings && canManage
              ? "Appuyez sur «\u00a0Enregistrer\u00a0» ci-dessous pour la rouvrir à votre nom."
              : "Demandez à la direction de l'ouvrir de nouveau."}
          </Alert>
        </div>
      )}
      {!services.length ? (
        canSettings ? (
          <CreerServices establishmentId={est.id} />
        ) : (
          <p className="text-sm text-muted">Aucun service réglé.</p>
        )
      ) : (
        <>
          <ul className="mb-3 space-y-1 text-sm">
            {services.map((x) => (
              <li key={x.id} className={x.active ? "" : "text-muted line-through"}>
                <b>{x.name}</b> · {serviceWhen(x)} · {x.serviceCapacity ?? "sans limite de"} couv.
              </li>
            ))}
          </ul>
          {!online.enabled && services.some((x) => x.active && !x.slotCapacity && !x.serviceCapacity) && (
            <p className="mb-3 text-sm text-warning" data-capacity-needed>
              Avant d&apos;ouvrir la page, indiquez combien de couverts chaque service peut prendre (Modifier les
              horaires) : sinon toutes les réservations de Google seraient acceptées.
            </p>
          )}
          {online.enabled && !pageCut && impasse && (
            <div className="mb-3" data-online-dead-end={impasse.kind}>
              {impasse.kind === "aucun_service" ? (
                <Alert
                  tone="warning"
                  title="Page ouverte, mais aucun service ouvert : vos clients ne trouvent aucune heure."
                >
                  {canSettings
                    ? "Cochez «\u00a0Ouvert\u00a0» sur un service dans «\u00a0Modifier les horaires\u00a0», ou fermez la page."
                    : "Prévenez la direction."}
                </Alert>
              ) : (
                <Alert
                  tone="warning"
                  title={`Page ouverte jusqu'à ${online.maxCovers} personnes, mais un créneau en prend ${impasse.max} au plus.`}
                >
                  Au-delà de {impasse.max}, le client ne trouve jamais d&apos;heure.{" "}
                  {canSettings
                    ? "Augmentez les couverts du service, ou baissez le nombre de personnes de la page."
                    : "Prévenez la direction."}
                </Alert>
              )}
            </div>
          )}
          {closedWeekdays.length > 0 && (
            <div className="mb-3" data-closed-weekdays={closedWeekdays.join(",")}>
              <Alert
                tone="warning"
                title={`Fermé dans HACCP, mais réservable en ligne : ${closedWeekdays.map((d) => JOURS[d - 1]).join(", ")}`}
              >
                {canSettings
                  ? "Décochez ce qui est fermé dans «\u00a0Modifier les horaires\u00a0», ou corrigez les jours de fermeture dans HACCP."
                  : "Prévenez la direction."}
              </Alert>
            </div>
          )}
          {canSettings && <ModifierHoraires establishmentId={est.id} services={services} />}
          {canSettings ? (
            <Reglages establishmentId={est.id} online={online} canGroups={canGroups} />
          ) : (
            <p className="text-sm">{pageCut ? "Coupée." : online.enabled ? "Ouverte." : "Fermée."}</p>
          )}
        </>
      )}
      {services.length > 0 && (
        <ClosedDays
          establishmentId={est.id}
          today={today}
          exceptions={exceptions}
          services={services.filter((x) => x.active).map((x) => ({ id: x.id, name: x.name }))}
          manage={canSettings}
          canGoogle={canGoogle}
          elsewhere={elsewhere}
          stillOpen={stillOpen}
        />
      )}
      {online.enabled && closedStatus(listing?.openStatus) && (
        <div className="mt-3" data-google-closed>
          <Alert tone="warning" title="Votre fiche Google indique que le restaurant est fermé.">
            La page de réservation accepte encore des clients : fermez-la ici, ou corrigez votre fiche dans{" "}
            {canGoogle ? (
              <Link href={`/referencement?e=${est.id}`} className="text-accent underline">
                Référencement
              </Link>
            ) : (
              "Référencement"
            )}
            .
          </Alert>
        </div>
      )}
      {online.enabled && !pageCut && pageUrl && (
        <p className="mt-3 text-sm">
          Votre page :{" "}
          <a href={pageUrl} target="_blank" rel="noreferrer" className="break-all text-accent underline" data-page-link>
            {pageUrl}
          </a>
        </p>
      )}
      {online.enabled && !pageCut && pageUrl && (
        <details className="mt-3" data-tracked-links>
          <summary className="cursor-pointer text-sm text-accent">Liens pour Instagram, Facebook et votre site</summary>
          <p className="mt-2 text-sm text-muted">
            Collez chacun à sa place : ALTAIR compte alors les clics et les réservations de chaque endroit (Marketing ›
            Aujourd&apos;hui).
          </p>
          <ul className="mt-2 divide-y divide-border">
            {LIENS.map((l) => (
              <li key={l.code} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0">
                  <b>{l.nom}</b>
                  <span className="block text-xs text-muted">{l.ou}</span>
                </span>
                <CopyButton text={`${pageUrl}/bouton/${l.code}`} label={`Copier le lien ${l.nom}`} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

/** Aucun service : midi et soir se créent d'un geste. */
function CreerServices({ establishmentId }: { establishmentId: string }) {
  return (
    <>
      <p className="mb-3 text-sm text-muted">
        Commencez par vos services : midi 12 h–14 h et soir 19 h–22 h tous les jours, avec le nombre de couverts que la
        salle peut prendre ; tout se modifie ensuite.
      </p>
      <ActionForm action={servicesAction} hidden={{ establishmentId: establishmentId }} submit="Créer Midi et Soir">
        <div className="max-w-48">
          <Label htmlFor="rg-cap">Couverts par service</Label>
          <Input id="rg-cap" name="serviceCapacity" type="number" min={1} max={5000} required />
        </div>
      </ActionForm>
    </>
  );
}

/** Un formulaire par service, replié. */
function ModifierHoraires({ establishmentId, services }: { establishmentId: string; services: Services }) {
  return (
    <details className="mb-3">
      <summary className="cursor-pointer text-sm text-accent">Modifier les horaires</summary>
      <DansLeVolet>
        <div className="mt-3 space-y-4">
          {services.map((x) => (
            <ServiceForm
              key={x.id}
              establishmentId={establishmentId}
              initial={{
                id: x.id,
                name: x.name,
                weekdays: x.weekdays,
                firstTime: x.firstTime,
                lastTime: x.lastTime,
                slotMinutes: x.slotMinutes,
                slotCapacity: x.slotCapacity ? String(x.slotCapacity) : "",
                serviceCapacity: x.serviceCapacity ? String(x.serviceCapacity) : "",
                durationMinutes: x.durationMinutes,
                active: x.active,
              }}
            />
          ))}
        </div>
      </DansLeVolet>
    </details>
  );
}

/** Ouverture, confirmation, groupes, délai et message de la page. */
function Reglages({
  establishmentId,
  online,
  canGroups,
}: {
  establishmentId: string;
  online: ReglagesPage;
  canGroups: boolean;
}) {
  return (
    <ActionForm
      action={openPageAction}
      hidden={{
        establishmentId: establishmentId,
        [CHAMPS_LUS]: champsLus({
          enabled: online.enabled ? "1" : "",
          autoConfirm: online.autoConfirm ? "1" : "",
          maxCovers: String(online.maxCovers),
          leadMinutes: String(online.leadMinutes),
          days: String(online.days),
          message: online.message,
          ...(canGroups ? { groups: online.groups ? "1" : "" } : {}),
        }),
      }}
      submit="Enregistrer"
    >
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="enabled" value="1" defaultChecked={online.enabled} className="h-5 w-5 shrink-0" />
        Page ouverte
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="autoConfirm"
          value="1"
          defaultChecked={online.autoConfirm}
          className="h-5 w-5 shrink-0"
        />
        Confirmer tout de suite
      </label>
      {canGroups && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="groups" value="1" defaultChecked={online.groups} className="h-5 w-5 shrink-0" />
          <span>
            Accepter les demandes de groupe (reçues dans{" "}
            <Link href={`/groupes?e=${establishmentId}`} className="text-accent underline">
              Groupes
            </Link>
            )
          </span>
        </label>
      )}
      <div className="max-w-40">
        <Label htmlFor="rg-max">Personnes max.</Label>
        <Input id="rg-max" name="maxCovers" type="number" min={1} max={50} defaultValue={online.maxCovers} />
      </div>
      <details>
        <summary className="cursor-pointer text-sm text-accent">Délai, horizon et message</summary>
        <div className="mt-3 space-y-3">
          <div className="grid max-w-md grid-cols-2 gap-3">
            <div>
              <Label htmlFor="rg-lead">Délai minimum (minutes)</Label>
              <Input
                id="rg-lead"
                name="leadMinutes"
                type="number"
                min={0}
                max={2880}
                defaultValue={online.leadMinutes}
              />
            </div>
            <div>
              <Label htmlFor="rg-days">Jours ouverts d&apos;avance</Label>
              <Input id="rg-days" name="days" type="number" min={1} max={365} defaultValue={online.days} />
            </div>
          </div>
          <div>
            <Label htmlFor="rg-message">Message affiché aux clients</Label>
            <Input id="rg-message" name="message" defaultValue={online.message ?? ""} />
          </div>
        </div>
      </details>
    </ActionForm>
  );
}
