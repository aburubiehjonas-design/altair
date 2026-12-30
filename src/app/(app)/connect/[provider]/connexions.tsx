/** Page d'un connecteur : état et réglages de chaque connexion. */
import { KeptSelect } from "@/components/ui/kept-select";
import Link from "next/link";
import { HEALTH_HELP, HEALTH_LABEL, HEALTH_TONE, intervalText } from "@/lib/integrations/health";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { autoSyncAction, disconnectConnectorAction, syncNowAction } from "../actions";
import { when, type Connecteur } from "./connecteur-commun";

const smallBase =
  "h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 lg:h-10 lg:text-meta";
const small = `${smallBase} hover:border-border-strong`;
const INTERVALS = [1, 3, 6, 12, 24, 48, 168];

type Droits = { manage: boolean; canSync: boolean; wholeAccount: boolean };
type Connexion = Connecteur["connections"][number];

export function Connexions({ d, ...droits }: { d: Connecteur } & Droits) {
  const { def } = d;
  return (
    <Card className="min-w-0">
      <CardTitle>Connexion{d.perEstablishment ? "s par établissement" : ""}</CardTitle>
      {!d.actionable ? (
        <div className="space-y-2 text-sm">
          <Alert tone="info" title="Connexion directe non disponible">
            {def.verificationNote} ALTAIR n&apos;affichera jamais ce service comme connecté sans un appel réel réussi.
          </Alert>
          {def.fallbackHref ? (
            <Link href={def.fallbackHref} className={buttonClass("primary", "sm")}>
              Mode de secours : {def.fallback}
            </Link>
          ) : (
            <p className="text-muted">Mode de secours : {def.fallback ?? "aucun pour l'instant"}.</p>
          )}
        </div>
      ) : (
        <ul className="space-y-4">
          {d.connections.map((c) => (
            <UneConnexion key={c.establishmentId ?? "org"} d={d} c={c} {...droits} />
          ))}
        </ul>
      )}
      {d.actionable && !droits.manage && (
        <p className="mt-3 text-xs text-muted">
          Seul le propriétaire ou un administrateur peut connecter, régler ou déconnecter ce service.
        </p>
      )}
    </Card>
  );
}

function UneConnexion({ d, c, manage, canSync, wholeAccount }: { d: Connecteur; c: Connexion } & Droits) {
  const { def } = d;
  const hidden = { provider: def.provider, establishmentId: c.establishmentId ?? "" };
  const live = c.hasSecret && c.status !== "disabled";
  return (
    <li className="rounded-xl border border-border bg-surface-2/60 p-4" data-health={c.health}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm font-semibold text-fg">{c.establishmentName ?? "Toute l'organisation"}</strong>
        <Badge tone={HEALTH_TONE[c.health]}>{HEALTH_LABEL[c.health]}</Badge>
      </div>
      <p className="mt-1 text-xs text-muted">
        {c.health === "failing" && !c.autoSync
          ? "La dernière lecture a échoué. Vérifiez l'accès puis relancez la lecture."
          : HEALTH_HELP[c.health]}
      </p>
      <EtatLectures c={c} syncable={d.syncable} />
      <div className="mt-3 flex flex-wrap items-start gap-2">
        {!live && d.setupHref && manage && (c.establishmentId || wholeAccount) && (
          <Link
            href={`${d.setupHref}${c.establishmentId ? `?e=${c.establishmentId}` : ""}`}
            className={buttonClass("primary", "sm")}
          >
            {c.status === "disabled" ? "Reconnecter" : "Connecter"}
          </Link>
        )}
        {live && d.setupHref && (
          <Link
            href={`${d.setupHref}${c.establishmentId ? `?e=${c.establishmentId}` : ""}`}
            className={buttonClass("secondary", "sm")}
          >
            Réglages de l&apos;accès
          </Link>
        )}
        {live && d.syncable && canSync && (
          <ActionForm
            action={syncNowAction}
            hidden={hidden}
            submit="Lire maintenant"
            pending="Lecture…"
            className="space-y-2"
            buttonClass={small}
          />
        )}
      </div>
      {live && d.syncable && manage && <LectureAuto c={c} hidden={hidden} />}
      {live && manage && (c.establishmentId || wholeAccount) && (
        <div className="mt-3 border-t border-border pt-3">
          <ActionForm
            action={disconnectConnectorAction}
            hidden={hidden}
            pending="Déconnexion…"
            className="space-y-2"
            buttonClass={`${smallBase} text-danger hover:border-danger`}
            submit={d.erasesData ? "Déconnecter et effacer les données lues" : "Déconnecter et effacer l'accès"}
            confirm={demandeDeconnexion(d, c.establishmentName)}
          />
        </div>
      )}
    </li>
  );
}

/** Ce que la déconnexion efface vraiment : les données lues seulement si le service les retire (C12-146). */
function demandeDeconnexion(d: Connecteur, lieu: string | null): string {
  const efface = d.erasesData
    ? "L'accès, toutes les données lues et l'historique des lectures seront effacés d'ALTAIR. Vos choix reviennent si vous reliez la même société."
    : d.syncable
      ? "L'accès et l'historique des lectures seront effacés d'ALTAIR. Les ventes déjà importées restent : elles se retirent depuis la page Ventes."
      : "L'accès sera effacé d'ALTAIR.";
  const avis =
    d.def.provider === "google_account"
      ? " Les avis lus chez Google seront retirés d'ALTAIR, les réponses prévues annulées et la publication automatique désactivée."
      : "";
  return `Déconnecter ${d.def.name}${lieu ? ` pour ${lieu}` : ""} ? ${efface}${avis} Rien n'est supprimé chez l'éditeur.`;
}

function EtatLectures({ c, syncable }: { c: Connexion; syncable: boolean }) {
  return (
    <dl className="mt-2 grid grid-cols-[minmax(0,150px)_minmax(0,1fr)] [overflow-wrap:anywhere] gap-x-3 gap-y-1 text-xs">
      <dt className="text-muted">Dernière lecture réussie</dt>
      <dd>{when(c.lastSyncAt)}</dd>
      {syncable && (
        <>
          <dt className="text-muted">Prochaine lecture</dt>
          <dd>
            {c.autoSync ? (c.nextSyncAt ? when(c.nextSyncAt) : "Suspendue (trop d'échecs)") : "Manuelle seulement"}
          </dd>
        </>
      )}
      {c.consecutiveFailures > 0 && (
        <>
          <dt className="text-muted">Échecs consécutifs</dt>
          <dd>{c.consecutiveFailures}</dd>
        </>
      )}
      {c.lastError && (
        <>
          <dt className="text-danger">Erreur détectée</dt>
          <dd className="text-danger">{c.lastError}</dd>
        </>
      )}
    </dl>
  );
}

function LectureAuto({ c, hidden }: { c: Connexion; hidden: Record<string, string> }) {
  return (
    <ActionForm
      action={autoSyncAction}
      hidden={hidden}
      submit="Enregistrer"
      className="mt-3 flex flex-wrap items-end gap-2 space-y-0"
      buttonClass={small}
    >
      <label className="text-xs">
        Lecture automatique
        <KeptSelect
          name="enabled"
          defaultValue={c.autoSync ? "1" : "0"}
          className="ml-2 h-10 rounded-btn border border-border px-3 text-sm text-fg"
        >
          <option value="0">Désactivée</option>
          <option value="1">Activée</option>
        </KeptSelect>
      </label>
      <label className="text-xs">
        Fréquence
        <KeptSelect
          name="intervalHours"
          defaultValue={String(c.syncIntervalHours)}
          className="ml-2 h-10 rounded-btn border border-border px-3 text-sm text-fg"
        >
          {[...new Set([...INTERVALS, c.syncIntervalHours])]
            .sort((a, b) => a - b)
            .map((h) => (
              <option key={h} value={h}>
                {intervalText(h)}
              </option>
            ))}
        </KeptSelect>
      </label>
    </ActionForm>
  );
}
