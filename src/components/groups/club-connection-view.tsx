import type { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getClubConnection } from "@/lib/services/marketing/group-bookings";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Input, Label } from "@/components/ui/primitives";
import { connectClubAction, disconnectClubAction, syncClubAction } from "@/app/(app)/groupes/actions";
import { dateFr } from "@/lib/format/premier-du-mois";

type Session = Awaited<ReturnType<typeof requirePage>>;
type Est = { id: string; name: string };

const stamp = (d: Date) =>
  dateFr({
    timeZone: "Europe/Paris",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
const small =
  "inline-flex h-11 items-center justify-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 lg:h-10";

/** État du compte du Club pour chaque établissement (un compte du Club par établissement). */
export async function clubStates(s: Session, establishments: Est[]) {
  return Promise.all(establishments.map(async (e) => ({ est: e, conn: await getClubConnection(s.ctx, e.id) })));
}

/**
 * Compte du Club des groupes, relié dans Réglages › Connexions (v0.634.2, demande du porteur du 19/12/2026 : tout se
 * relie sur cette page, plus dans Groupes). Chaque établissement relie son propre compte du Club.
 */
export function ClubConnectionView({ s, states }: { s: Session; states: Awaited<ReturnType<typeof clubStates>> }) {
  const canSettings = hasPermission(s.ctx, "reservations.settings") && hasPermission(s.ctx, "reservations.manage");
  const canSync = hasPermission(s.ctx, "reservations.manage");
  const unavailable = states.find((x) => x.conn.unavailable)?.conn.unavailable;
  if (unavailable)
    return (
      <Alert tone="info" title="Lecture automatique en préparation">
        {unavailable}
      </Alert>
    );
  return (
    <ul className="space-y-5" data-club-account>
      {states.map(({ est, conn }) => (
        <li key={est.id} className="space-y-2" data-establishment={est.name}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">{est.name}</span>
            {conn.connected ? <Badge tone="success">Relié</Badge> : <Badge>À relier</Badge>}
          </div>
          {conn.connected ? (
            <>
              <p className="text-xs text-muted">
                {conn.lastSyncAt ? `Dernière lecture : ${stamp(conn.lastSyncAt)}` : "Première lecture en attente"} ·
                lecture toutes les 15 min
              </p>
              {conn.lastError && <Alert tone="warning" title={`Dernière lecture en échec : ${conn.lastError}`} />}
              <div className="flex flex-wrap gap-2">
                {canSync && (
                  <ActionForm
                    action={syncClubAction}
                    hidden={{ establishmentId: est.id }}
                    quoi={est.name}
                    submit="Lire maintenant"
                    pending="Lecture…"
                    buttonClass={small}
                    className="space-y-0"
                  />
                )}
                {canSettings && (
                  <ActionForm
                    action={disconnectClubAction}
                    hidden={{ establishmentId: est.id }}
                    quoi={est.name}
                    submit="Délier"
                    confirm="Arrêter la lecture du compte du Club ? L'identifiant est effacé, les groupes reçus restent."
                    buttonClass={`${small} text-danger`}
                    className="space-y-0"
                  />
                )}
              </div>
            </>
          ) : canSettings ? (
            <ActionForm
              action={connectClubAction}
              hidden={{ establishmentId: est.id }}
              quoi={est.name}
              submit="Relier le compte"
              pending="Connexion au Club…"
              reset
            >
              <p className="text-xs text-muted">
                Les identifiants du site du Club. Chiffrés, jamais réaffichés. ALTAIR lit seulement.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor={`club-login-${est.id}`} required>
                    Identifiant
                  </Label>
                  <Input id={`club-login-${est.id}`} name="login" autoComplete="off" required />
                </div>
                <div>
                  <Label htmlFor={`club-password-${est.id}`} required>
                    Mot de passe
                  </Label>
                  <Input
                    id={`club-password-${est.id}`}
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    required
                  />
                </div>
              </div>
            </ActionForm>
          ) : (
            <p className="text-xs text-muted">Seule la direction peut relier ce compte.</p>
          )}
        </li>
      ))}
    </ul>
  );
}
