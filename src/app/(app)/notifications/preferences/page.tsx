import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { getPreferences } from "@/lib/services/core/notification-center";
import { CHANNELS, topicShown } from "@/lib/notify/catalog";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label, PageHeader, tableClass } from "@/components/ui/primitives";
import { phoneAction, removePushAction, testNotificationAction } from "../actions";
import { PrefToggle, PushActivate } from "./client";
import { frDateTime } from "@/lib/format/date-heure";
import { Hint } from "@/components/ui/hint";
import { AccountSubNav } from "@/components/shell/account-sub-nav";
import { formatPhone } from "@/lib/contact";

export const metadata: Metadata = { title: "Mes notifications" };

export default async function PreferencesPage() {
  const s = await requirePage();
  const p = await getPreferences(s.ctx);
  // RG-06 (audit Réglages, 16/12/2026) : sujets des modules ouverts seulement ; colonne SMS cachée tant qu'aucun envoi réel n'existe.
  const view = viewOf(s.org);
  const topics = p.categories.filter((c) => topicShown(c, (slug) => moduleVisible(slug, view)));
  const channels = CHANNELS.filter((c) => c.code !== "sms" || p.sms.real);
  return (
    <>
      <AccountSubNav />
      <PageHeader
        eyebrow="Réglages · Mon compte"
        title="Mes notifications"
        description="Où ALTAIR vous prévient, sujet par sujet. Ces choix sont les vôtres et valent pour tous vos restaurants."
      />
      <p className="mt-2 text-sm text-muted" data-pref-autosave>
        Pas de bouton à cliquer : chaque case est enregistrée dès que vous la cochez ou la décochez, et « Enregistré »
        s&apos;affiche à côté.
      </p>
      {!p.mailActive && <Alert tone="info" title="E-mails en attente : aucune boîte d'envoi connectée." />}
      <Card className="mt-4 overflow-x-auto p-0">
        <table
          className={`${tableClass} [&_th]:whitespace-nowrap max-sm:[&_td:first-child]:min-w-[13rem] max-sm:[&_td:not(:first-child)]:min-w-[7.5rem]`}
        >
          <thead>
            <tr>
              <th>Sujet</th>
              {channels.map((c) => (
                <th key={c.code} title={c.hint}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {topics.map((c) => (
              <tr key={c.code}>
                <td>
                  <span className="inline-flex items-center gap-1.5 font-semibold text-fg">
                    {c.label}
                    <Hint text={c.description} />
                  </span>
                </td>
                {c.channels
                  .filter((ch) => ch.channel !== "sms" || p.sms.real)
                  .map((ch) => (
                    <td key={ch.channel} className="align-middle">
                      {ch.mode === "choice" ? (
                        <PrefToggle
                          category={c.code}
                          channel={ch.channel}
                          enabled={ch.enabled}
                          label={`${c.label} : ${CHANNELS.find((x) => x.code === ch.channel)?.label}`}
                        />
                      ) : ch.mode === "always" ? (
                        <Badge tone="neutral" title="Toujours affiché">
                          Toujours
                        </Badge>
                      ) : ch.mode === "elsewhere" ? (
                        <Link
                          href={ch.href!}
                          className="text-xs text-accent hover:underline"
                          title={`Réglé ${ch.where}`}
                          aria-label={`Réglé ${ch.where}`}
                        >
                          Réglé ailleurs
                        </Link>
                      ) : (
                        <span className="text-xs text-muted">—</span>
                      )}
                    </td>
                  ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <div className={`mt-6 grid gap-4 ${p.sms.real ? "lg:grid-cols-2" : ""}`}>
        <Card>
          <CardTitle>Push (téléphone, ordinateur)</CardTitle>
          {p.pushAvailable ? (
            <PushActivate />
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
                  <span>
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
                    buttonClass="inline-flex h-8 shrink-0 items-center justify-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-danger hover:text-danger disabled:cursor-not-allowed disabled:opacity-50"
                  />
                </li>
              ))}
            </ul>
          )}
        </Card>
        {p.sms.real && (
          <Card>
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
      </div>

      <Card className="mt-4">
        <CardTitle>Essayer</CardTitle>
        <ActionForm action={testNotificationAction} submit="M'envoyer un essai" pending="Envoi…" />
      </Card>
    </>
  );
}
