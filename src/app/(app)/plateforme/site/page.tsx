import Link from "next/link";
import { notFound } from "next/navigation";
import { pluriel } from "@/lib/format/pluriel";
import { param } from "@/lib/web/params";
import { requirePage } from "@/lib/auth/session";
import {
  isPlatformAdmin,
  listPlatformMailboxes,
  platformMailState,
  signupChangedOn,
} from "@/lib/services/platform/platform";
import { getPlatformSettings } from "@/lib/services/platform/platform-settings";
import { listIncidents } from "@/lib/services/platform/platform-incidents";
import { incidentDuration } from "@/lib/platform/incidents";
import { overall, systemChecks, type CheckStatus } from "@/lib/services/platform/supervision";
import { ActionForm } from "@/components/ui/action-form";
import { Pager } from "@/components/ui/pager";
import { Alert, Badge, Card, CardTitle, Label, Select } from "@/components/ui/primitives";
import { setPlatformMailAction, setSignupOpenAction } from "../actions";
import { dateTimeFr as dateTime } from "../tabs";
import { AdminCodeField } from "../admin-code-field";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Site");
export const dynamic = "force-dynamic";

const CHECK_TONE: Record<CheckStatus, "success" | "warning" | "danger" | "neutral"> = {
  ok: "success",
  attention: "warning",
  panne: "danger",
  inconnu: "neutral",
};
const DOT: Record<CheckStatus, string> = {
  ok: "bg-success",
  attention: "bg-warning",
  panne: "bg-danger",
  inconnu: "bg-border-strong",
};
const RANK: Record<CheckStatus, number> = { panne: 0, attention: 1, inconnu: 2, ok: 3 };
const CHECK_LABEL: Record<CheckStatus, string> = {
  ok: "OK",
  attention: "À surveiller",
  panne: "En panne",
  inconnu: "Non mesuré",
};

/** Réglages du site : supervision, inscriptions, boîte d'envoi (administrateur ALTAIR seulement, relu en base). */
export default async function PlatformSitePage({
  searchParams,
}: {
  searchParams: Promise<{ incidents?: string | string[] }>;
}) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const now = new Date();
  const [settings, boxes, mail, checks, incidents, signupChangedAt] = await Promise.all([
    getPlatformSettings(),
    listPlatformMailboxes(s.user.id),
    platformMailState(s.user.id),
    systemChecks(s.user.id),
    listIncidents(s.user.id, Number(param((await searchParams).incidents) ?? 1), now),
    signupChangedOn(s.user.id),
  ]);
  const health = overall(checks);
  // La boîte choisie reste dans la liste même coupée : sinon « Aucune » s'affichait et l'enregistrer retirait le choix (C14-073).
  const selectable = boxes.filter((b) => b.active || b.organizationId === settings.mailOrganizationId);
  return (
    <>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="grid gap-6">
          <Card data-supervision>
            <CardTitle
              hint="Contrôles techniques d'ALTAIR, relus à chaque affichage."
              action={<Badge tone={CHECK_TONE[health]}>{CHECK_LABEL[health]}</Badge>}
            >
              Santé du site
            </CardTitle>
            <ul className="divide-y divide-border">
              {/* À regarder d'abord : pannes, puis points à surveiller, puis le reste (ordre d'origine gardé). */}
              {[...checks]
                .sort((x, y) => RANK[x.status] - RANK[y.status])
                .map((c) => (
                  <li key={c.code} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                    <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${DOT[c.status]}`} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <span className="text-sm font-medium text-fg">{c.label}</span>
                        <Badge tone={CHECK_TONE[c.status]}>{CHECK_LABEL[c.status]}</Badge>
                      </span>
                      <span className="block text-xs text-muted">{c.detail}</span>
                      {!!c.items?.length && (
                        <ul className="mt-1.5 space-y-1" data-supervision-details={c.code}>
                          {c.items.map((x, i) => (
                            <li key={i} className="text-xs text-muted">
                              <Link
                                href={`/plateforme/${x.organizationId}`}
                                className="inline-flex min-h-6 items-center font-medium text-accent hover:underline"
                              >
                                {x.label}
                              </Link>{" "}
                              : {x.detail}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </li>
                ))}
            </ul>
          </Card>
          <Card id="incidents" data-incidents>
            <CardTitle
              hint="Relevés toutes les 15 minutes, du premier défaut au retour à la normale. Vous êtes prévenu dans la cloche en cas de panne, ou si le disque, la mémoire ou une tâche automatique (deux passes de suite) demande votre attention."
              action={
                incidents.open ? (
                  <Badge tone="warning">{incidents.open} en cours</Badge>
                ) : (
                  <Badge tone="success">Aucun en cours</Badge>
                )
              }
            >
              Incidents
            </CardTitle>
            {incidents.total === 0 ? (
              <p className="text-sm text-muted">Aucun incident relevé pour l&apos;instant.</p>
            ) : (
              <>
                <p className="mb-2 text-xs text-muted">
                  {pluriel(incidents.last30, "incident")} sur les 30 derniers jours.
                </p>
                <ul className="divide-y divide-border">
                  {incidents.items.map((i) => (
                    <li key={i.id} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0" data-incident>
                      <span
                        className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${DOT[i.endedAt ? "ok" : i.status]}`}
                        aria-hidden
                      />
                      <div className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                          <span className="text-sm font-medium text-fg">{i.label}</span>
                          <Badge tone={i.endedAt ? "neutral" : CHECK_TONE[i.status]}>
                            {i.endedAt ? "Terminé" : `${CHECK_LABEL[i.status]}, en cours`}
                          </Badge>
                        </span>
                        <span className="block break-words text-xs text-muted first-letter:uppercase">{i.detail}</span>
                        <span className="block text-xs text-muted">
                          Le {dateTime(i.startedAt)}, {i.endedAt ? "pendant" : "depuis"}{" "}
                          {incidentDuration(i.startedAt, i.endedAt ?? now)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
                <Pager
                  page={incidents.page}
                  pages={incidents.pages}
                  href={(n) => `/plateforme/site${n > 1 ? `?incidents=${n}` : ""}#incidents`}
                  label="Pages des incidents"
                  className="mt-4"
                />
              </>
            )}
          </Card>
        </div>
        <div className="grid gap-6">
          <Card>
            <CardTitle
              hint={signupChangedAt ? `Dernière modification : ${dateTime(signupChangedAt)}` : undefined}
              action={
                settings.signupOpen ? <Badge tone="success">Ouvertes</Badge> : <Badge tone="warning">Fermées</Badge>
              }
            >
              Inscriptions
            </CardTitle>
            <p className="mb-3 text-sm text-muted">
              {settings.signupOpen
                ? "De nouveaux restaurants peuvent créer leur compte."
                : "La page d'inscription l'indique aux visiteurs."}
            </p>
            {settings.signupOpen && !mail.usable && (
              <p className="mb-3 text-sm text-warning">
                Aucune boîte d&apos;envoi utilisable : inscription indisponible.
              </p>
            )}
            <ActionForm
              action={setSignupOpenAction}
              hidden={{ open: settings.signupOpen ? "0" : "1" }}
              submit={settings.signupOpen ? "Fermer les inscriptions" : "Ouvrir les inscriptions"}
              pending="Enregistrement…"
              confirm={
                settings.signupOpen
                  ? "Fermer les inscriptions de nouveaux restaurants ?"
                  : "Ouvrir les inscriptions à tous les restaurants ?"
              }
            >
              <AdminCodeField id="pf-signup-code" />
            </ActionForm>
          </Card>
          <Card>
            <CardTitle hint="E-mails envoyés par ALTAIR (mot de passe oublié…).">Boîte d&apos;envoi</CardTitle>
            <div className="mb-3">
              {mail.usable && mail.isTest ? (
                <Alert tone="success" title={`${mail.address ?? "Boîte"} · ${mail.name ?? ""}`} />
              ) : mail.usable ? (
                <Alert tone="warning" title={`${mail.name ?? "Boîte choisie"} : pas une organisation de test`} />
              ) : (
                <Alert tone="danger" title="Aucune boîte utilisable">
                  Connectez le Gmail de votre société de test (Réglages › Connexions), puis choisissez-la ici.
                </Alert>
              )}
            </div>
            {boxes.length === 0 ? (
              <p className="text-sm text-muted">Aucune organisation de test.</p>
            ) : (
              <>
                <ul className="mb-3 divide-y divide-border text-sm">
                  {boxes.map((b) => (
                    <li key={b.organizationId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span>
                        <span className="font-medium">{b.name}</span> ·{" "}
                        <span className="text-muted">{b.address || "Aucune adresse Gmail enregistrée"}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        {mail.organizationId === b.organizationId && <Badge tone="info">Choisie</Badge>}
                        {b.active ? (
                          <Badge tone="success">Connectée</Badge>
                        ) : (
                          <Badge tone="warning">Non connectée</Badge>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
                <ActionForm
                  action={setPlatformMailAction}
                  submit="Enregistrer"
                  pending="Enregistrement…"
                  confirm="Changer la boîte d'envoi ?"
                >
                  <Label htmlFor="pf-mail">Boîte</Label>
                  <Select
                    id="pf-mail"
                    name="organizationId"
                    defaultValue={
                      settings.mailOrganizationId &&
                      selectable.some((b) => b.organizationId === settings.mailOrganizationId)
                        ? settings.mailOrganizationId
                        : ""
                    }
                  >
                    <option value="">Aucune</option>
                    {selectable.map((b) => (
                      <option key={b.organizationId} value={b.organizationId}>
                        {b.name} · {b.address}
                        {b.active ? "" : " (non connectée)"}
                      </option>
                    ))}
                  </Select>
                  <p className="text-xs text-muted">
                    {mail.source === "variable"
                      ? `Sans choix ici, ALTAIR utilise la boîte prévue par la configuration du serveur : ${mail.name ?? "introuvable"}.`
                      : "Sans aucune boîte, les nouveaux restaurants ne peuvent plus s'inscrire."}
                  </p>
                  <AdminCodeField id="pf-mail-code" />
                </ActionForm>
              </>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
