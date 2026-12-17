import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { summaryRecipientCandidates, weeklyGroupSummary } from "@/lib/services/steering/group-dashboard";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import {
  FREQUENCIES,
  GROUP_SUMMARY_NAME,
  SEND_TIMES,
  WEEKDAYS,
  canScheduleGroupSummary,
  listSchedules,
  scheduleLabel,
} from "@/lib/services/steering/reports";
import { activeMailConfig } from "@/lib/services/core/mail";
import { publicAppUrl } from "@/lib/scheduler";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, Input, Label, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { addGroupSummaryAction, removeGroupSummaryAction } from "./actions";

export const metadata: Metadata = { title: "Résumé du groupe" };
const small =
  "h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2 lg:h-9";
const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export default async function GroupSummaryPage() {
  const s = await requirePage("dashboard.view");
  const manage = canScheduleGroupSummary(s.ctx);
  const [{ summary, dashboard }, schedules, mail, people] = await Promise.all([
    weeklyGroupSummary(s.ctx, s.org.name, todayParis(), publicAppUrl() ?? "https://altair.paris"),
    manage ? listSchedules(s.ctx, undefined, { kind: "groupe" }) : [],
    manage ? activeMailConfig(s.ctx.organizationId) : null,
    summaryRecipientCandidates(s.ctx),
  ]);
  return (
    <>
      <PageHeader
        eyebrow={s.org.name}
        title="Résumé du groupe par e-mail"
        description="Les chiffres de tous vos établissements envoyés automatiquement par e-mail, au jour et à l'heure que vous choisissez : la période écoulée comparée à la précédente."
        actions={
          <Link
            href={`/groupe?from=${dashboard.period.from}&to=${dashboard.period.to}&cmp=precedente`}
            className={buttonClass("secondary", "sm")}
          >
            Ouvrir le tableau de bord de la semaine dernière
          </Link>
        }
      />

      {manage && (
        <Card className="mb-6 space-y-4" id="envoi" data-group-schedules>
          <CardTitle hint="Propriétaire, direction et gérants">Envois automatiques</CardTitle>
          {!mail && (
            <Alert tone="warning" title="Boîte d'envoi non configurée">
              Connectez la boîte Gmail de l&apos;organisation dans Équipe › E-mails : sans elle, aucun résumé ne part.
            </Alert>
          )}
          <p className="text-sm text-muted" data-group-sms>
            Par SMS ou sur le téléphone : chaque membre de l&apos;équipe coché reçoit aussi le chiffre d&apos;affaires
            et les alertes urgentes en quelques mots, selon ses choix dans{" "}
            <Link href="/notifications" className="text-accent hover:underline">
              Notifications
            </Link>{" "}
            (sujet « Résumé du groupe », numéro de téléphone à renseigner). Les SMS sont simulés tant qu&apos;aucun
            prestataire n&apos;est choisi : rien n&apos;est envoyé ni facturé.
          </p>
          {schedules.length === 0 ? (
            <p className="text-sm text-muted">Aucun envoi programmé.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {schedules.map(({ s: x }) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2 py-2" data-schedule>
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{scheduleLabel(x)}</span>
                    <span className="block text-xs text-muted">
                      {x.recipients.join(", ")}
                      {x.notifyInApp ? " · notification" : ""}
                      {x.lastSentAt ? ` · dernier envoi le ${stamp(x.lastSentAt)}` : ""}
                    </span>
                  </span>
                  <ActionForm
                    action={removeGroupSummaryAction}
                    hidden={{ id: x.id }}
                    submit="Supprimer"
                    pending="…"
                    className="space-y-1"
                    buttonClass={`${small} text-danger hover:border-danger`}
                    confirm="Supprimer cet envoi automatique ?"
                  />
                </li>
              ))}
            </ul>
          )}
          <ActionForm action={addGroupSummaryAction} submit="Programmer l'envoi" pending="Enregistrement…" reset>
            <div>
              <Label htmlFor="gs-n" required>
                Nom
              </Label>
              <Input id="gs-n" name="name" defaultValue={GROUP_SUMMARY_NAME} required minLength={2} maxLength={80} />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="min-w-0">
                <Label htmlFor="gs-f" required>
                  Fréquence
                </Label>
                <Select id="gs-f" name="frequency" defaultValue="weekly" className="h-11 w-full lg:h-9">
                  {FREQUENCIES.map((f) => (
                    <option key={f.code} value={f.code}>
                      {f.code === "weekly"
                        ? "Chaque semaine (semaine écoulée)"
                        : f.code === "monthly"
                          ? "Le 1er du mois (mois écoulé)"
                          : "Chaque jour choisi (la veille)"}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="min-w-0">
                <Label htmlFor="gs-d">Jour (chaque semaine)</Label>
                <Select id="gs-d" name="weekday" defaultValue="1" className="h-11 w-full lg:h-9">
                  {WEEKDAYS.map((w) => (
                    <option key={w.n} value={w.n}>
                      {w.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="min-w-0">
                <Label htmlFor="gs-t" required>
                  Heure
                </Label>
                <Select id="gs-t" name="sendTime" defaultValue="07:00" className="h-11 w-full lg:h-9">
                  {SEND_TIMES.map((t) => (
                    <option key={t} value={t}>
                      {t.replace(":", " h ")}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <fieldset className="min-w-0">
              <legend className="mb-1.5 text-xs font-medium text-muted">
                Jours d&apos;envoi (seulement pour « chaque jour choisi »)
              </legend>
              <div className="flex flex-wrap gap-1">
                {WEEKDAYS.map((w) => (
                  <label
                    key={w.n}
                    className="flex min-h-11 items-center gap-1.5 rounded-btn px-2 text-sm hover:bg-surface-2 lg:min-h-9"
                  >
                    <input type="checkbox" name="weekdays" value={w.n} defaultChecked={w.n <= 5} className="h-4 w-4" />
                    {w.short}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex min-h-11 items-center gap-2 text-sm lg:min-h-9">
              <input type="checkbox" name="notifyInApp" defaultChecked className="h-4 w-4" />
              Notification dans ALTAIR
            </label>
            {people.length > 0 && (
              <fieldset className="min-w-0" data-recipient-members>
                <legend className="mb-1.5 text-xs font-medium text-muted">Destinataires de l&apos;équipe</legend>
                <div className="flex flex-wrap gap-1">
                  {people.map((m) => (
                    <label
                      key={m.email}
                      className="flex min-h-11 items-center gap-1.5 rounded-btn px-2 text-sm hover:bg-surface-2 lg:min-h-9"
                    >
                      <input
                        type="checkbox"
                        name="members"
                        value={m.email}
                        defaultChecked={m.email === s.user.email}
                        className="h-4 w-4"
                      />
                      {m.name}
                      <span className="text-xs text-muted">
                        ({ROLE_LABEL[m.role as keyof typeof ROLE_LABEL] ?? m.role})
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <div>
              <Label htmlFor="gs-r">Autres adresses</Label>
              <Input
                id="gs-r"
                name="recipients"
                placeholder="associe@exemple.fr, expert-comptable@exemple.fr"
                maxLength={800}
              />
              <p className="mt-1 text-xs text-muted">
                Cochez les membres et ajoutez d&apos;autres adresses si besoin (10 au total, séparées par des virgules).
                Le résumé part à l&apos;heure choisie (à 15 minutes près) par la boîte Gmail de l&apos;organisation,
                avec les droits de la personne qui le programme. L&apos;arrêt d&apos;urgence des automatisations le
                suspend aussi. Envoi par SMS : dès que le centre de notifications sera en ligne.
              </p>
            </div>
          </ActionForm>
        </Card>
      )}

      <Card data-weekly-summary>
        <CardTitle hint="Aperçu de l'e-mail pour la semaine dernière">{summary.subject}</CardTitle>
        <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{summary.text}</pre>
      </Card>
    </>
  );
}
