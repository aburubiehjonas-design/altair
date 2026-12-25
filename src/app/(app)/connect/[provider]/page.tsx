import { KeptSelect } from "@/components/ui/kept-select";
import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { AVAILABILITY_LABEL, VERIFICATION_LABEL, type Availability } from "@/lib/integrations/registry";
import {
  HEALTH_HELP,
  HEALTH_LABEL,
  HEALTH_TONE,
  OUTCOME_LABEL,
  TRIGGER_LABEL,
  type SyncOutcome,
} from "@/lib/integrations/health";
import { connectorDetail } from "@/lib/services/account/connect";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { autoSyncAction, disconnectConnectorAction, syncNowAction } from "../actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "ALTAIR Connect" };

const AVAIL_TONE: Record<Availability, "success" | "warning" | "danger" | "neutral"> = {
  verified: "success",
  to_verify: "warning",
  access_required: "neutral",
  unavailable: "danger",
};
const OUTCOME_TONE: Record<SyncOutcome, "success" | "warning" | "danger"> = {
  success: "success",
  partial: "warning",
  error: "danger",
};
const when = (x: Date | null) =>
  x
    ? x.toLocaleString("fr-FR", {
        timeZone: "Europe/Paris",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";
const smallBase =
  "h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 lg:h-10 lg:text-meta";
const small = `${smallBase} hover:border-border-strong`;
/** Source de la vérification : le nom du site suffit, l'adresse complète est dans « Détails techniques ». */
const sourceText = (s: string) => s.replace(/https?:\/\/([^\s/;,)]+)[^\s;)]*/g, "$1");
const INTERVALS = [1, 3, 6, 12, 24, 48, 168];
const num = (v: unknown) => (typeof v === "string" && /^\d{1,7}$/.test(v) ? Number(v) : null);

export default async function ConnectorPage({
  params,
  searchParams,
}: {
  params: Promise<{ provider: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("connect.view");
  const { provider } = await params;
  const sp = await searchParams;
  const d = await connectorDetail(s.ctx, provider);
  if (!d) notFound();
  const { def } = d;
  const manage = hasPermission(s.ctx, "connect.manage");
  const canSync = hasPermission(s.ctx, "bank.manage");
  const wholeAccount = await coversAllEstablishments(s.ctx);
  const erased = sp.deconnecte === "1" ? { records: num(sp.efface) ?? 0, history: num(sp.historique) ?? 0 } : null;

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Connect"
        title={def.name}
        meta={`${def.category} · ${VERIFICATION_LABEL[def.verification]}. Aucune connexion n'est simulée : l'état ci-dessous vient des derniers appels réels.`}
        actions={
          <Link href="/connect" className={`${buttonClass("secondary", "sm")} max-lg:hidden`}>
            ← Tous les connecteurs
          </Link>
        }
      />

      {erased && (
        <div className="mb-4" aria-live="polite">
          <Alert
            tone="success"
            title={`${def.name} déconnecté. Accès effacé${erased.records ? `, ${pluriel(erased.records, "donnée lue effacée")}` : ""}${erased.history ? `, ${pluriel(erased.history, "ligne d'historique effacée", "lignes d'historique effacées")}` : ""}. Rien n'a été supprimé chez l'éditeur.`}
          />
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-2" data-connector-detail={def.provider}>
        <Badge tone={AVAIL_TONE[d.availability]}>{AVAILABILITY_LABEL[d.availability]}</Badge>
        <span className="min-w-0 text-xs text-muted [overflow-wrap:anywhere]">
          Fiche vérifiée le {def.checkedOn.split("-").reverse().join("/")} · source : {sourceText(def.source)}
        </span>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="min-w-0">
          <CardTitle>Connexion{d.perEstablishment ? "s par établissement" : ""}</CardTitle>
          {!d.actionable ? (
            <div className="space-y-2 text-sm">
              <Alert tone="info" title="Connexion directe non disponible">
                {def.verificationNote} ALTAIR n&apos;affichera jamais ce service comme connecté sans un appel réel
                réussi.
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
              {d.connections.map((c) => {
                const hidden = { provider: def.provider, establishmentId: c.establishmentId ?? "" };
                const live = c.hasSecret && c.status !== "disabled";
                return (
                  <li
                    key={c.establishmentId ?? "org"}
                    className="rounded-xl border border-border bg-surface-2/60 p-4"
                    data-health={c.health}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-sm font-semibold text-fg">
                        {c.establishmentName ?? "Toute l'organisation"}
                      </strong>
                      <Badge tone={HEALTH_TONE[c.health]}>{HEALTH_LABEL[c.health]}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {c.health === "failing" && !c.autoSync
                        ? "La dernière lecture a échoué. Vérifiez l'accès puis relancez la lecture."
                        : HEALTH_HELP[c.health]}
                    </p>
                    <dl className="mt-2 grid grid-cols-[minmax(0,150px)_minmax(0,1fr)] [overflow-wrap:anywhere] gap-x-3 gap-y-1 text-xs">
                      <dt className="text-muted">Dernière lecture réussie</dt>
                      <dd>{when(c.lastSyncAt)}</dd>
                      {d.syncable && (
                        <>
                          <dt className="text-muted">Prochaine lecture</dt>
                          <dd>
                            {c.autoSync
                              ? c.nextSyncAt
                                ? when(c.nextSyncAt)
                                : "Suspendue (trop d'échecs)"
                              : "Manuelle seulement"}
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
                    {live && d.syncable && manage && (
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
                          toutes les
                          <KeptSelect
                            name="intervalHours"
                            defaultValue={String(c.syncIntervalHours)}
                            className="ml-2 h-10 rounded-btn border border-border px-3 text-sm text-fg"
                          >
                            {[...new Set([...INTERVALS, c.syncIntervalHours])]
                              .sort((a, b) => a - b)
                              .map((h) => (
                                <option key={h} value={h}>
                                  {h === 168 ? "semaine" : `${h} h`}
                                </option>
                              ))}
                          </KeptSelect>
                        </label>
                      </ActionForm>
                    )}
                    {live && manage && (c.establishmentId || wholeAccount) && (
                      <div className="mt-3 border-t border-border pt-3">
                        <ActionForm
                          action={disconnectConnectorAction}
                          hidden={hidden}
                          pending="Déconnexion…"
                          className="space-y-2"
                          buttonClass={`${smallBase} text-danger hover:border-danger`}
                          submit={
                            d.syncable ? "Déconnecter et effacer les données lues" : "Déconnecter et effacer l'accès"
                          }
                          confirm={`Déconnecter ${def.name}${c.establishmentName ? ` pour ${c.establishmentName}` : ""} ? L'accès${d.syncable ? ", toutes les données lues et l'historique des lectures" : ""} seront effacés d'ALTAIR.${def.provider === "google_account" ? " Les avis lus chez Google seront retirés d'ALTAIR, les réponses prévues annulées et la publication automatique désactivée." : ""} Rien n'est supprimé chez l'éditeur.`}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {d.actionable && !manage && (
            <p className="mt-3 text-xs text-muted">
              Seul le propriétaire ou un administrateur peut connecter, régler ou déconnecter ce service.
            </p>
          )}
        </Card>

        <div className="grid min-w-0 content-start gap-6">
          <Card>
            <CardTitle>Ce qu&apos;ALTAIR lit et écrit</CardTitle>
            {/* Audit Marketing MK-24 : l'essentiel en mots simples, les détails techniques repliés. */}
            <dl className="grid grid-cols-[minmax(0,130px)_minmax(0,1fr)] [overflow-wrap:anywhere] gap-x-3 gap-y-1.5 text-xs">
              <dt className="text-muted">Données</dt>
              <dd>{def.dataScope}</dd>
              <dt className="text-muted">Sans connexion</dt>
              <dd>{def.fallback ?? "Aucune solution de secours pour l'instant"}</dd>
            </dl>
            <details className="mt-3 text-xs" data-tech-details>
              <summary className="cursor-pointer text-muted">Détails techniques</summary>
              <dl className="mt-2 grid grid-cols-[minmax(0,130px)_minmax(0,1fr)] [overflow-wrap:anywhere] gap-x-3 gap-y-1.5">
                <dt className="text-muted">Service utilisé</dt>
                <dd>{def.officialApi}</dd>
                <dt className="text-muted">Accès</dt>
                <dd>{def.auth}</dd>
                <dt className="text-muted">Source</dt>
                <dd>{def.source}</dd>
              </dl>
              {def.docsUrl && (
                <a
                  href={def.docsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${buttonClass("secondary", "sm")} mt-3`}
                >
                  Documentation officielle ↗
                </a>
              )}
            </details>
          </Card>

          <Card>
            <CardTitle>Données récupérées</CardTitle>
            {d.held.length ? (
              <ul className="space-y-1 text-sm" data-held>
                {d.held.map((h) => (
                  <li key={`${h.establishmentName}-${h.label}`}>
                    {h.establishmentName} · {h.label} : <strong>{h.count}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Aucune donnée de ce service n&apos;est conservée dans ALTAIR.</p>
            )}
            {d.missing.length > 0 && (
              <>
                <h3 className="mt-4 text-xs font-semibold uppercase tracking-wider text-muted">Données manquantes</h3>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-xs" data-missing>
                  {d.missing.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              </>
            )}
          </Card>

          {d.mapping.length > 0 && (
            <Card>
              <CardTitle
                hint={
                  def.provider === "google_account"
                    ? "ALTAIR n'écrit sur Google que ce que vous avez validé, ou réglé pour partir tout seul."
                    : "Lecture seule : rien n'est écrit chez l'éditeur."
                }
              >
                Correspondance des données
              </CardTitle>
              <ul className="divide-y divide-border" data-mapping>
                {d.mapping.map((m) => (
                  <li key={m.from} className="py-3 text-sm [overflow-wrap:anywhere] first:pt-0 last:pb-0">
                    <p>
                      <span className="text-muted">{m.from}</span> <span aria-hidden>→</span>
                      <span className="sr-only"> devient </span> <strong className="font-semibold">{m.to}</strong>
                    </p>
                    {m.note && <p className="mt-1 text-xs text-muted">{m.note}</p>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      {d.syncable && (
        <Card className="mt-6">
          <CardTitle hint="50 dernières lectures. Effacé à la déconnexion.">Historique des lectures</CardTitle>
          {d.history.length ? (
            <div className="overflow-x-auto">
              <table className={tableClass} data-sync-history>
                <thead>
                  <tr>
                    <th>Début</th>
                    <th>Établissement</th>
                    <th>Type</th>
                    <th>Résultat</th>
                    <th>Éléments lus</th>
                    <th>Erreurs</th>
                  </tr>
                </thead>
                <tbody>
                  {d.history.map((h) => {
                    const counts = Object.entries(h.counts as Record<string, number>)
                      .map(([k, n]) => `${k.replace(/_/g, " ")} : ${n}`)
                      .join(" · ");
                    const errors = Object.values(h.errors as Record<string, string>).join(" · ");
                    const outcome = h.outcome as SyncOutcome;
                    return (
                      <tr key={h.id}>
                        <td className="whitespace-nowrap">{when(h.startedAt)}</td>
                        <td>{h.establishmentName ?? "—"}</td>
                        <td>{TRIGGER_LABEL[h.trigger as "manual" | "auto"] ?? h.trigger}</td>
                        <td>
                          <Badge tone={OUTCOME_TONE[outcome] ?? "neutral"}>{OUTCOME_LABEL[outcome] ?? h.outcome}</Badge>
                        </td>
                        <td className="text-xs">{counts || "—"}</td>
                        <td className="text-xs text-danger">{errors || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted">Aucune lecture enregistrée.</p>
          )}
        </Card>
      )}
    </>
  );
}
