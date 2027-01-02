import { prefId } from "@/lib/notify/pref-id";
import Link from "next/link";
import type { ModuleView } from "@/lib/modules/packs";
import type { getPreferences } from "@/lib/services/core/notification-preferences";
import { LEAVE_PREF, NIGHT_FROM, NIGHT_PREF, NIGHT_TO, SHIFT_PREF, urgencesDeNuit } from "@/lib/notify/priority";
import { REMIND_BEFORE_HOURS, REMIND_EVE_HOUR } from "@/lib/team/rappel-service";
import { ASSISTANCE_OWN_ACCOUNT, inAssistance } from "@/lib/services/core/assistance-guard";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { phoneAction, removePushAction, testNotificationAction } from "@/app/(app)/notifications/actions";
import { PrefToggle, PushActivate } from "@/app/(app)/notifications/preferences/client";
import { frDateTime } from "@/lib/format/date-heure";
import { formatPhone } from "@/lib/contact";

type Prefs = Awaited<ReturnType<typeof getPreferences>>;

/** E-mails coupés, limite du jour ou dernière adresse refusée. */
export function MailAlerts({ p, profile }: { p: Prefs; profile: string }) {
  return (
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
              <Link href={profile} className="font-semibold underline">
                Corriger mon adresse
              </Link>
            </span>
          ) : (
            "L'envoi a échoué, votre adresse n'est pas en cause. La notification reste dans ALTAIR."
          )}
        </Alert>
      )}
    </div>
  );
}

/** Appareils de la personne : nuit, congés, activation, liste et essai. */
export function DevicesCard({ p, employee, view }: { p: Prefs; employee: boolean; view: ModuleView }) {
  return (
    <Card className="mt-4">
      <CardTitle>Téléphone et ordinateur</CardTitle>
      <NightChoice on={p.quietNight} employee={employee} view={view} />
      {p.shiftReminder !== null && <ShiftChoice on={p.shiftReminder} />}
      {!employee && p.quietLeave !== null && <LeaveChoice on={p.quietLeave} />}
      {p.lostDevices.length > 0 && <LostDevices list={p.lostDevices} />}
      {inAssistance() ? (
        // C07-192 : activer ici abonnerait l'appareil d'ALTAIR, le serveur le refuse ; l'essai reste possible pour aider.
        <p className="text-sm text-muted" data-assistance-blocked>
          {ASSISTANCE_OWN_ACCOUNT}
        </p>
      ) : p.pushAvailable ? (
        <PushActivate lost={p.lostDevices.map((d) => d.label)} registered={p.devices.length > 0} />
      ) : (
        <p className="text-sm text-muted">Indisponible : la clé de chiffrement du serveur n&apos;est pas configurée.</p>
      )}
      {p.devices.length > 0 && <DeviceList list={p.devices} />}
      <div className="mt-4 border-t border-border pt-4">
        <p className="mb-2 text-sm text-muted">Vérifiez que tout arrive bien : l&apos;essai part tout de suite.</p>
        <ActionForm action={testNotificationAction} submit="M'envoyer un essai" pending="Envoi…" />
      </div>
    </Card>
  );
}

function NightChoice({ on, employee, view }: { on: boolean; employee: boolean; view: ModuleView }) {
  return (
    <div className="mb-3 flex items-start gap-3" data-pref-night>
      <PrefToggle category={NIGHT_PREF} channel="push" enabled={on} label="La nuit, seulement les urgences" />
      <div className="pt-2.5 text-sm">
        <label
          htmlFor={prefId(NIGHT_PREF, "push")}
          className="-my-2.5 block cursor-pointer py-2.5 font-semibold text-fg"
          aria-hidden
        >
          La nuit, seulement les urgences
        </label>
        <p className="mt-0.5 text-xs leading-snug text-muted">
          De {NIGHT_FROM} h à {NIGHT_TO} h, vos appareils ne sonnent que pour ce qui ne peut pas attendre :{" "}
          {employee
            ? "pointage oublié, horaires changés pour le lendemain, alerte de sécurité."
            : `${urgencesDeNuit(view.packs).join(", ")}.`}{" "}
          Le reste arrive à {NIGHT_TO} h, e-mails compris.
        </p>
      </div>
    </div>
  );
}

function ShiftChoice({ on }: { on: boolean }) {
  return (
    <div className="mb-3 flex items-start gap-3" data-pref-shift>
      <PrefToggle category={SHIFT_PREF} channel="push" enabled={on} label="Me rappeler mes services" />
      <div className="pt-2.5 text-sm">
        <label
          htmlFor={prefId(SHIFT_PREF, "push")}
          className="-my-2.5 block cursor-pointer py-2.5 font-semibold text-fg"
          aria-hidden
        >
          Me rappeler mes services
        </label>
        <p className="mt-0.5 text-xs leading-snug text-muted">
          Un rappel {REMIND_BEFORE_HOURS} h avant votre premier service de la journée, ou la veille à {REMIND_EVE_HOUR}{" "}
          h s&apos;il commence avant 10 h. Rien les jours de repos ou d&apos;absence.
        </p>
      </div>
    </div>
  );
}

function LeaveChoice({ on }: { on: boolean }) {
  return (
    <div className="mb-3 flex items-start gap-3" data-pref-leave>
      <PrefToggle
        category={LEAVE_PREF}
        channel="push"
        enabled={on}
        label="Pendant mes congés, seulement les urgences"
      />
      <div className="pt-2.5 text-sm">
        <label
          htmlFor={prefId(LEAVE_PREF, "push")}
          className="-my-2.5 block cursor-pointer py-2.5 font-semibold text-fg"
          aria-hidden
        >
          Pendant mes congés, seulement les urgences
        </label>
        <p className="mt-0.5 text-xs leading-snug text-muted">
          En congé ou en arrêt au planning, les alertes de l&apos;équipe restent dans ALTAIR si un collègue présent est
          prévenu. Ce qui vous concerne (planning, paie, documents) arrive toujours.
        </p>
      </div>
    </div>
  );
}

function LostDevices({ list }: { list: Prefs["lostDevices"] }) {
  return (
    <div className="mb-3" data-push-lost>
      <Alert
        tone="warning"
        title={
          list.length === 1
            ? `${list[0]!.label} ne reçoit plus vos notifications depuis le ${frDateTime(list[0]!.at)}.`
            : `Ces appareils ne reçoivent plus vos notifications : ${list.map((d) => d.label).join(", ")}.`
        }
      >
        Les notifications y sont coupées, ou l&apos;application a été retirée. Pour les recevoir à nouveau, ouvrez cette
        page depuis l&apos;appareil et activez-le.
      </Alert>
    </div>
  );
}

function DeviceList({ list }: { list: Prefs["devices"] }) {
  return (
    <ul className="mt-3 space-y-2">
      {list.map((d) => (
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
  );
}

export function SmsCard({ provider, phone }: { provider: Prefs["sms"]["provider"]; phone: Prefs["phone"] }) {
  return (
    <Card className="mt-4">
      <CardTitle>SMS</CardTitle>
      <p className="mb-2 text-sm text-muted">
        Prestataire : <Badge tone="warning">{provider}</Badge>
      </p>
      <ActionForm action={phoneAction} submit="Enregistrer">
        <div>
          <Label htmlFor="phone">Mon portable</Label>
          <Input
            id="phone"
            name="phone"
            defaultValue={formatPhone(phone)}
            placeholder="06 12 34 56 78"
            inputMode="tel"
            autoComplete="tel"
            maxLength={40}
          />
        </div>
      </ActionForm>
    </Card>
  );
}
