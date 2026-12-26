import { ChevronDown } from "lucide-react";
import { ponctuation } from "@/lib/format/ponctuation";
import Link from "next/link";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { getPreferences } from "@/lib/services/core/notification-preferences";
import { CHANNELS, TOPIC_GROUPS, topicShown } from "@/lib/notify/catalog";
import { LEAVE_PREF, NIGHT_FROM, NIGHT_PREF, NIGHT_TO } from "@/lib/notify/priority";
import { moduleVisible, type ModuleView } from "@/lib/modules/packs";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { phoneAction, removePushAction, testNotificationAction } from "@/app/(app)/notifications/actions";
import { PrefToggle, PushActivate } from "@/app/(app)/notifications/preferences/client";
import { frDateTime } from "@/lib/format/date-heure";
import { formatPhone } from "@/lib/contact";
import { pluriel } from "@/lib/format/pluriel";

/** Nom court du canal à côté de la case, au téléphone. */
const SHORT: Record<string, string> = { in_app: "ALTAIR", email: "E-mail", push: "Téléphone", sms: "SMS" };

/**
 * Réglages des notifications, partagés par ALTAIR et « Mon espace » (audit 360°, chantier 16). Une ligne par sujet : au
 * téléphone, les cases sont sous le sujet, avec leur nom ; avant la v0.901, un tableau de 4 colonnes cachait E-mail et
 * Téléphone hors de l'écran.
 */
export async function NotificationSettings({
  ctx,
  view,
  only,
}: {
  ctx: AccessContext;
  view: ModuleView;
  /** Sujets utiles à cette personne (compte « Mon planning » seul) ; tous sinon. */
  only?: readonly string[];
}) {
  const p = await getPreferences(ctx);
  // RG-06 (audit Réglages, 16/12/2026) : sujets des modules ouverts seulement ; SMS caché tant qu'aucun envoi réel n'existe.
  const topics = p.categories.filter(
    (c) =>
      topicShown(
        c,
        (slug) => moduleVisible(slug, view),
        (perm) => hasPermission(ctx, perm),
      ) &&
      (!only || only.includes(c.code)),
  );
  const channels = CHANNELS.filter((c) => c.code !== "sms" || p.sms.real);
  const cols =
    channels.length === 4
      ? "@2xl:grid-cols-[minmax(0,1fr)_repeat(4,6.5rem)]"
      : "@2xl:grid-cols-[minmax(0,1fr)_repeat(3,7rem)]";
  // Peu de sujets (compte salarié) : une seule liste, rien à ouvrir.
  const groups =
    topics.length > 6
      ? TOPIC_GROUPS.map((g) => ({
          label: g.label,
          topics: g.codes.flatMap((code) => topics.filter((t) => t.code === code)),
        })).filter((g) => g.topics.length > 0)
      : [];
  /** « 5 sujets · téléphone 5, e-mail 3 » : ce qui est allumé se lit sans ouvrir le groupe. */
  const summaryOf = (list: typeof topics) => {
    const count = (channel: string) =>
      list.filter((t) => t.channels.some((ch) => ch.channel === channel && ch.mode === "choice" && ch.enabled)).length;
    return `${pluriel(list.length, "sujet")} · ${count("push")} sur le téléphone, ${count("email")} par e-mail`;
  };
  const row = (c: (typeof topics)[number]) => (
    <li
      key={c.code}
      data-pref-topic={c.code}
      className={`grid gap-x-3 gap-y-1 px-4 py-3 @2xl:items-center ${channels.length === 4 ? "grid-cols-2" : "grid-cols-3"} @max-[15rem]:grid-cols-1 ${cols}`}
    >
      <div className="col-span-full @2xl:col-span-1">
        <p className="text-sm font-semibold text-fg">{c.label}</p>
        <p className="mt-0.5 text-xs leading-snug text-muted">{ponctuation(c.description)}</p>
      </div>
      {c.channels
        .filter((ch) => ch.channel !== "sms" || p.sms.real)
        .map((ch) => (
          <div key={ch.channel} className="flex min-h-11 items-center gap-2 @2xl:justify-center">
            {ch.mode === "choice" ? (
              <PrefToggle
                category={c.code}
                channel={ch.channel}
                enabled={ch.enabled}
                short={SHORT[ch.channel] ?? ""}
                label={`${c.label} : ${CHANNELS.find((x) => x.code === ch.channel)?.label}`}
              />
            ) : ch.mode === "always" ? (
              <Badge tone="neutral" title="Toujours affiché dans ALTAIR">
                Toujours
              </Badge>
            ) : ch.mode === "elsewhere" ? (
              <Link
                href={ch.href!}
                className="inline-flex min-h-11 items-center text-xs text-accent hover:underline"
                title={`Réglé ${ch.where}`}
                aria-label={`Réglé ${ch.where}`}
              >
                Réglé ailleurs
              </Link>
            ) : (
              <span className="text-xs text-muted">
                <span className="sr-only">Pas envoyé par ce moyen</span>
                <span aria-hidden>—</span>
              </span>
            )}
          </div>
        ))}
    </li>
  );
  return (
    <>
      <p className="text-sm text-muted" data-pref-autosave>
        Pas de bouton à cliquer : chaque case est enregistrée dès que vous la touchez.
      </p>
      <div className="mt-3 space-y-3 empty:hidden">
        {!p.mailActive && !p.mailLimit && (
          <Alert tone="warning" title="Aucun e-mail ne part en ce moment : aucune boîte d'envoi n'est connectée." />
        )}
        {p.mailLimit && (
          <Alert
            tone="warning"
            title="La limite d'e-mails du jour est atteinte : jusqu'à demain, vos notifications arrivent dans ALTAIR et sur vos appareils, pas par e-mail."
          />
        )}
        {p.mailFailure && (
          <Alert
            tone="warning"
            title={`Un e-mail n'a pas pu vous être remis le ${frDateTime(p.mailFailure.at)} : « ${p.mailFailure.title} ».`}
          >
            {p.mailFailure.address ? (
              <span data-mail-address>
                L&apos;adresse {p.mailFailure.address} est refusée.{" "}
                <Link href={only ? "/mon-planning/compte" : "/profil"} className="font-semibold underline">
                  Corriger mon adresse
                </Link>
              </span>
            ) : (
              "L'envoi a échoué, votre adresse n'est pas en cause. La notification reste dans ALTAIR."
            )}
          </Alert>
        )}
      </div>
      {/* Avant la liste : au téléphone, activer et essayer l'appareil était tout en bas, après quatre écrans. */}
      <Card className="mt-4">
        <CardTitle>Téléphone et ordinateur</CardTitle>
        <div className="mb-3 flex items-start gap-3" data-pref-night>
          <PrefToggle
            category={NIGHT_PREF}
            channel="push"
            enabled={p.quietNight}
            label="La nuit, seulement les urgences"
          />
          <div className="pt-2.5 text-sm">
            <p className="font-semibold text-fg" aria-hidden>
              La nuit, seulement les urgences
            </p>
            <p className="mt-0.5 text-xs leading-snug text-muted">
              De {NIGHT_FROM} h à {NIGHT_TO} h, vos appareils ne sonnent que pour ce qui ne peut pas attendre :{" "}
              {only
                ? "pointage oublié, horaires changés pour le lendemain, alerte de sécurité."
                : "température hors plage, suspicion d'intoxication, rappel d'un fournisseur, panne, alerte de sécurité, pointage oublié, horaires changés pour le lendemain."}{" "}
              Le reste arrive à {NIGHT_TO} h, e-mails compris.
            </p>
          </div>
        </div>
        {!only && p.quietLeave !== null && (
          <div className="mb-3 flex items-start gap-3" data-pref-leave>
            <PrefToggle
              category={LEAVE_PREF}
              channel="push"
              enabled={p.quietLeave}
              label="Pendant mes congés, seulement les urgences"
            />
            <div className="pt-2.5 text-sm">
              <p className="font-semibold text-fg" aria-hidden>
                Pendant mes congés, seulement les urgences
              </p>
              <p className="mt-0.5 text-xs leading-snug text-muted">
                En congé ou en arrêt au planning, les alertes de l&apos;équipe restent dans ALTAIR si un collègue
                présent est prévenu. Ce qui vous concerne (planning, paie, documents) arrive toujours.
              </p>
            </div>
          </div>
        )}
        {p.lostDevices.length > 0 && (
          <div className="mb-3" data-push-lost>
            <Alert
              tone="warning"
              title={
                p.lostDevices.length === 1
                  ? `${p.lostDevices[0]!.label} ne reçoit plus vos notifications depuis le ${frDateTime(p.lostDevices[0]!.at)}.`
                  : `Ces appareils ne reçoivent plus vos notifications : ${p.lostDevices.map((d) => d.label).join(", ")}.`
              }
            >
              Les notifications y sont coupées, ou l&apos;application a été retirée. Pour les recevoir à nouveau, ouvrez
              cette page depuis l&apos;appareil et activez-le.
            </Alert>
          </div>
        )}
        {p.pushAvailable ? (
          <PushActivate lost={p.lostDevices.map((d) => d.label)} registered={p.devices.length > 0} />
        ) : (
          <p className="text-sm text-muted">
            Indisponible : la clé de chiffrement du serveur n&apos;est pas configurée.
          </p>
        )}
        {p.devices.length > 0 && (
          <ul className="mt-3 space-y-2">
            {p.devices.map((d) => (
              <li
                key={d.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-2/60 px-3 py-2.5 text-sm"
              >
                <span className="min-w-0">
                  <span className="font-medium text-fg">{d.label}</span>
                  <span className="block text-xs text-muted">
                    Activé le {frDateTime(d.createdAt)}
                    {d.lastSuccessAt ? ` · dernier envoi ${frDateTime(d.lastSuccessAt)}` : ""}
                  </span>
                  {d.issue && (
                    <span className="block text-xs font-semibold text-danger" data-push-issue>
                      {d.issue}
                    </span>
                  )}
                </span>
                <ActionForm
                  action={removePushAction}
                  hidden={{ id: d.id }}
                  submit="Retirer"
                  pending="…"
                  className="space-y-1"
                  buttonClass="inline-flex h-9 shrink-0 items-center justify-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-danger hover:text-danger disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:h-11"
                />
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 border-t border-border pt-4">
          <p className="mb-2 text-sm text-muted">Vérifiez que tout arrive bien : l&apos;essai part tout de suite.</p>
          <ActionForm action={testNotificationAction} submit="M'envoyer un essai" pending="Envoi…" />
        </div>
      </Card>
      <div className="@container mt-4 rounded-[var(--radius-card)] border border-border bg-surface">
        <div
          aria-hidden
          className={`hidden gap-x-3 border-b border-border px-4 py-2.5 text-xs font-semibold text-muted @2xl:grid ${cols}`}
        >
          <span>Sujet</span>
          {channels.map((c) => (
            <span key={c.code} title={c.hint} className="text-center">
              {c.code === "push" ? "Téléphone, ordinateur" : c.label}
            </span>
          ))}
        </div>
        {groups.length > 1 ? (
          <div className="divide-y divide-border">
            {groups.map((g) => (
              // Replié au téléphone, toujours ouvert à l'ordinateur (règles .phone-fold de globals.css).
              <details key={g.label} className="phone-fold group" data-pref-group={g.label}>
                <summary className="phone-fold-summary flex min-h-16 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-fg">{g.label}</span>
                    <span className="mt-0.5 block text-xs text-muted">{summaryOf(g.topics)}</span>
                  </span>
                  <ChevronDown
                    aria-hidden
                    className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180"
                  />
                </summary>
                <div>
                  <h2 className="bg-surface-2/60 px-4 py-2 text-xs font-semibold text-muted max-sm:hidden">
                    {g.label}
                  </h2>
                  <ul className="divide-y divide-border border-t border-border">{g.topics.map(row)}</ul>
                </div>
              </details>
            ))}
          </div>
        ) : (
          <ul className="divide-y divide-border">{topics.map(row)}</ul>
        )}
      </div>
      {p.sms.real && (
        <Card className="mt-4">
          <CardTitle>SMS</CardTitle>
          <p className="mb-2 text-sm text-muted">
            Prestataire : <Badge tone="warning">{p.sms.provider}</Badge>
          </p>
          <ActionForm action={phoneAction} submit="Enregistrer">
            <div>
              <Label htmlFor="phone">Mon portable</Label>
              <Input
                id="phone"
                name="phone"
                defaultValue={formatPhone(p.phone)}
                placeholder="06 12 34 56 78"
                inputMode="tel"
                autoComplete="tel"
                maxLength={40}
              />
            </div>
          </ActionForm>
        </Card>
      )}
    </>
  );
}
