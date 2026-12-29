"use client";
/** Colonne de gauche de la borne : heure, consignes, retards et connexion. */

import { memo } from "react";
import { useClientValue } from "@/lib/react/use-client-value";
import { Info, Maximize, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { CLOCK_KIND_LABEL, KIOSK_OFFLINE_MAX_AGE_DAYS, SERVICE_DAY_CUTOFF_HOUR } from "@/lib/team/clock";
import { kioskEveLabel, kioskNobodyMissing } from "@/lib/team/emargement";
import type { KioskCard } from "@/lib/services/team/emargement";
import { agoText, type Refused } from "@/lib/team/borne";
import { pluriel } from "@/lib/format/pluriel";
import { fmtTime, fmtDayTime } from "./borne-commun";
import { type SynchroBorne } from "./borne-synchro";
import { dateFr } from "@/lib/format/premier-du-mois";

/** Heure de Paris, date et service en cours la nuit. */
function Heure({ b, establishmentName }: { b: SynchroBorne; establishmentName: string }) {
  const { now } = b;
  const time = now ? fmtTime(now) : "--:--";
  const date = now
    ? dateFr({
        timeZone: "Europe/Paris",
        weekday: "long",
        day: "numeric",
        month: "long",
      }).format(now)
    : "";
  const eve = now ? kioskEveLabel(now) : null;
  return (
    <div className="text-center">
      {/* La date suit l'horloge de l'appareil, connue après l'affichage : sa ligne est gardée (\u00a0). */}
      <p className="text-sm font-medium text-muted first-letter:uppercase">{date || "\u00a0"}</p>
      <p
        className="num font-display text-6xl font-bold sm:text-7xl leading-none tracking-[-0.04em] text-fg tabular-nums"
        aria-live="off"
      >
        {time}
      </p>
      <p className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">{establishmentName}</p>
      {eve && (
        <p className="mt-2 rounded-xl bg-surface px-3 py-1.5 text-sm font-medium text-fg" data-kiosk-eve>
          Service du {eve}, jusqu&apos;à {SERVICE_DAY_CUTOFF_HOUR} h
        </p>
      )}
    </div>
  );
}

/** Une longue coupure peut en laisser des centaines, jusqu'à ce que le responsable les ait notés. */
const ListeRefus = memo(function ListeRefus({ refused }: { refused: Refused[] }) {
  return (
    <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto text-fg">
      {refused.map((r) => (
        <li key={`${r.employeeId}-${r.kind}-${r.at}`} className="[overflow-wrap:anywhere]">
          <span className="font-medium">{r.name}</span> : {CLOCK_KIND_LABEL[r.kind].toLowerCase()} du {fmtDayTime(r.at)}
          . <span className="text-muted">{r.reason}</span>
        </li>
      ))}
    </ul>
  );
});

/** Réglage des photos, appareil retiré, horaires d'un autre jour et pointages refusés. */
function Consignes({ b, stale }: { b: SynchroBorne; stale: boolean }) {
  const { device, board, removed, refused, noterRefus } = b;
  return (
    <>
      <p className="flex items-start gap-2 rounded-2xl border border-info/40 bg-info/8 p-3 text-sm text-fg">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden />
        {board.photoMode === "toujours"
          ? "Photo et signature à chaque pointage."
          : board.photoMode === "hasard"
            ? "Signature à chaque pointage, photo de temps en temps."
            : "Signature à chaque pointage."}
      </p>
      {removed && (
        <div role="alert" className="rounded-2xl border border-danger/40 bg-danger/8 p-3 text-sm" data-kiosk-removed>
          <p className="font-semibold text-fg">
            {device ? "Cette tablette n'est plus reliée à ALTAIR." : "Votre session a expiré."}
          </p>
          <p className="mt-1 text-muted">
            {device
              ? `Un responsable la relie à nouveau avec un code. Les pointages faits en attendant sont gardés ici ${KIOSK_OFFLINE_MAX_AGE_DAYS} jours.`
              : `Reconnectez-vous. Les pointages faits en attendant sont gardés ici ${KIOSK_OFFLINE_MAX_AGE_DAYS} jours.`}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-2 h-11 rounded-full bg-accent px-5 font-semibold text-white touch-manipulation"
          >
            {device ? "Relier la tablette" : "Se reconnecter"}
          </button>
        </div>
      )}
      {stale && (
        <p className="rounded-2xl border border-warning/40 bg-warning/8 p-3 text-sm text-fg" data-kiosk-stale>
          Horaires du jour pas encore reçus : touchez votre nom pour pointer.
        </p>
      )}
      {refused.length > 0 && (
        <div role="alert" className="rounded-2xl border border-danger/40 bg-danger/8 p-3 text-sm" data-kiosk-refused>
          <p className="font-semibold text-fg">
            {pluriel(refused.length, "pointage refusé", "pointages refusés")} : le responsable{" "}
            {refused.length > 1 ? "les" : "le"} saisit à la main
          </p>
          <ListeRefus refused={refused} />
          <button
            type="button"
            onClick={noterRefus}
            className="mt-2 h-11 rounded-full border border-border bg-surface px-5 font-semibold text-fg touch-manipulation"
          >
            C&apos;est noté
          </button>
        </div>
      )}
    </>
  );
}

/** Les personnes attendues qui n'ont pas pointé. Mémorisée : l'heure avance chaque seconde, pas cette liste. */
const PasArrives = memo(function PasArrives({
  notArrived,
  planned,
}: {
  notArrived: KioskCard[];
  planned: KioskCard[];
}) {
  return (
    <section
      aria-label="Pas encore arrivés"
      className="hidden max-h-56 min-h-0 flex-1 overflow-y-auto rounded-2xl border border-border bg-surface p-3 sm:block lg:max-h-none"
    >
      {notArrived.length ? (
        <ul className="divide-y divide-border">
          {notArrived.map((c) => (
            <li key={c.employeeId} className="flex items-center gap-3 py-2.5">
              <span
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-bold text-accent"
                aria-hidden
              >
                {c.initials}
              </span>
              <p className="min-w-0 text-sm text-fg [overflow-wrap:anywhere]">
                <span className="font-semibold">{c.name}</span>{" "}
                {c.missed && c.status !== "en_retard"
                  ? `n'a pas pointé pour le service de ${c.missed.replace(":", " h ")}`
                  : c.status === "absent"
                    ? "n'est pas venu à un shift déjà passé"
                    : "n'a pas enregistré son arrivée"}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        // AP2-12 (v0.741) : sans aucun shift prévu aujourd'hui, « tout le monde est arrivé » laissait croire à un service.
        <p className="p-2 text-sm text-muted">{kioskNobodyMissing(planned.map((c) => c.status))}</p>
      )}
    </section>
  );
});

/** En ligne, hors ligne, pointages en attente, actualiser et plein écran. */
function Connexion({ b }: { b: SynchroBorne }) {
  const { device, board, now, online, removed, queued, syncing, sync } = b;
  const canFull = useClientValue(() => !!document.fullscreenEnabled, true);
  const syncAgo = agoText(now ? now.getTime() - new Date(board.syncedAt).getTime() : 0);
  return (
    <div className="flex items-center gap-2">
      <div
        role="status"
        className={`flex min-w-0 flex-1 items-center gap-3 rounded-2xl border p-3 ${online && !queued && !removed ? "border-border bg-surface" : "border-warning/40 bg-warning/8"}`}
      >
        {online && !removed ? (
          <Wifi className="h-5 w-5 shrink-0 text-success" aria-hidden />
        ) : (
          <WifiOff className="h-5 w-5 shrink-0 text-warning" aria-hidden />
        )}
        <span className="min-w-0 text-sm">
          <span className="block font-semibold">
            {removed
              ? device
                ? "Tablette à relier"
                : "Session expirée"
              : online
                ? "Vous êtes en ligne"
                : "Hors ligne"}
          </span>
          <span className="block text-xs text-muted">
            {queued ? `${pluriel(queued, "pointage")} en attente d'envoi` : `Dernière mise à jour ${syncAgo}`}
          </span>
        </span>
      </div>
      <button
        type="button"
        onClick={() => {
          void sync();
        }}
        aria-label="Actualiser"
        className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-border bg-surface shadow-xs hover:bg-surface-2"
      >
        <RefreshCw className={`h-5 w-5 ${syncing ? "animate-spin" : ""}`} aria-hidden />
      </button>
      {canFull && (
        <button
          type="button"
          onClick={() => void document.documentElement.requestFullscreen?.().catch(() => undefined)}
          aria-label="Plein écran"
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-border bg-surface shadow-xs hover:bg-surface-2"
        >
          <Maximize className="h-5 w-5" aria-hidden />
        </button>
      )}
    </div>
  );
}

/** Ce qu'on lit sans toucher sa carte. */
export function ColonneGauche({
  b,
  establishmentName,
  stale,
  notArrived,
  planned,
}: {
  b: SynchroBorne;
  establishmentName: string;
  stale: boolean;
  notArrived: KioskCard[];
  planned: KioskCard[];
}) {
  return (
    <aside className="flex min-h-0 min-w-0 flex-col gap-4 rounded-3xl border border-border bg-surface-2/60 p-4">
      <Heure b={b} establishmentName={establishmentName} />
      <Consignes b={b} stale={stale} />
      <PasArrives notArrived={notArrived} planned={planned} />
      <Connexion b={b} />
    </aside>
  );
}
