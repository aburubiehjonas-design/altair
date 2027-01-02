/** Une alerte pour une personne, canal par canal : e-mail, téléphone, SMS. Chaque envoi laisse sa ligne d'historique. */
import { type DB } from "@/lib/db/pool";
import {
  categoryOf,
  type TemplateChannel,
  type Template,
  type TemplateVars,
  renderFor,
  DEFAULT_TEMPLATES,
} from "@/lib/notify/catalog";
import { activeSmsProvider } from "@/lib/notify/sms";
import { ADDRESS_REFUSED } from "@/lib/mail/refus";
import { pushLevel } from "@/lib/notify/priority";
import { devicesForHref } from "@/lib/notify/devices";
import { linksToNotice, linksToCompany } from "@/lib/notify/company-link";
import { enqueueMailId } from "@/lib/services/core/mail";
import {
  type Tx,
  type NotificationInput,
  type DispatchResult,
  D,
  firstName,
  validEmail,
  BAD_ADDRESS,
  maskPhone,
} from "@/lib/services/core/notification-commun";
import type { Destinataire, Reglages } from "@/lib/services/core/notification-reglages";

export type Envoi = {
  dbx: DB | Tx;
  organizationId: string;
  orgName?: string;
  n: NotificationInput;
  cat: ReturnType<typeof categoryOf>;
  kind: string;
  title: string;
  body: string;
  href: string | null;
  reglages: Reglages;
  base: { organizationId: string; category: string; title: string };
  /** Écrites ensemble à la fin. */
  deliveries: (typeof D.$inferInsert)[];
  res: DispatchResult;
};
type Personne = { p: Destinataire; noticeId: string | null; vars: TemplateVars; link: string | null };

// Personnalisation des modèles retirée (v0.569, demande du porteur du 18/12/2026) : le texte par défaut part toujours ;
// les modèles déjà enregistrés sont gardés en base mais plus utilisés.
const tpl = (_c: TemplateChannel): Template | null => null;

export async function parEmail(
  { dbx, organizationId, orgName, n, kind, body, href, reglages, base, deliveries, res }: Envoi,
  { p, noticeId, vars, link }: Personne,
) {
  const { cfg, later, mailGrouped, noBox, onceADay, quiet, quietNight, refused, security, several, wantMail } =
    reglages;
  if (!wantMail(p.id)) deliveries.push({ ...base, userId: p.id, channel: "email", status: "desactive" });
  else if (!cfg)
    deliveries.push({
      ...base,
      userId: p.id,
      channel: "email",
      status: "indisponible",
      error: noBox,
    });
  else if (refused.has(p.id))
    deliveries.push({ ...base, userId: p.id, channel: "email", status: "echec", error: ADDRESS_REFUSED });
  else {
    const custom = tpl("email");
    const m = custom
      ? (({ subject, body: text }) => ({ subject, text }))(renderFor("email", custom, vars))
      : n.email
        ? n.email({ firstName: firstName(p.name), link, cfg })
        : (({ subject, body: text }) => ({ subject, text }))(
            // Personne de plusieurs sociétés : l'e-mail dit laquelle, comme le téléphone.
            renderFor("email", DEFAULT_TEMPLATES.email, {
              ...vars,
              message: several.has(p.id) ? [orgName, body].filter(Boolean).join(" · ") : body,
            }),
          );
    // La nuit, un e-mail fait sonner le même téléphone : il attend 7 h avec le reste.
    const wait = quietNight(p.id) ? later : null;
    const together = mailGrouped;
    // Ouvrir la page de l'alerte depuis l'e-mail la marque comme lue dans la cloche.
    const said = href && noticeId ? linksToNotice(m.text, cfg.appUrl, href, noticeId) : m.text;
    const text = `${said}\n\n—\nChoisir les e-mails que je reçois : ${cfg.appUrl}/notifications/preferences`;
    const id = await enqueueMailId(
      dbx,
      organizationId,
      {
        kind,
        to: p.email,
        subject: m.subject,
        text: several.has(p.id) ? linksToCompany(text, cfg.appUrl, organizationId) : text,
        alert: !n.email && !security,
        security,
        notBefore: wait ?? together,
      },
      cfg,
    );
    deliveries.push({
      ...base,
      userId: p.id,
      channel: "email",
      status: id ? "en_attente" : "echec",
      emailOutboxId: id,
      notificationId: noticeId,
      payload:
        onceADay || together || quiet(p.id)
          ? {
              body: "",
              href,
              kind,
              ...(quiet(p.id) ? { quiet: true } : {}),
              ...(n.email ? { own: true } : {}),
              ...(wait && noticeId
                ? { night: true }
                : together
                  ? { grouped: true, ...(noticeId ? {} : { noBell: true }) }
                  : {}),
            }
          : n.email
            ? { body: "", href, own: true }
            : null,
      error: id ? null : validEmail(p.email) ? "Limite d'envoi d'e-mails atteinte pour les alertes." : BAD_ADDRESS,
    });
    if (id) res.email++;
  }
}

/** Une ligne par appareil, envoyée après la transaction. */
export function parTelephone(
  { n, cat, kind, title, href, reglages, base, deliveries, res }: Envoi,
  { p, noticeId, vars }: Personne,
) {
  const { grouped, later, quiet, quietNight, subs } = reglages;
  const m = renderFor("push", tpl("push") ?? DEFAULT_TEMPLATES.push, vars);
  const mine = subs.filter((x) => x.userId === p.id);
  for (const s of pushLevel(cat.code, kind) === "urgent" ? mine : devicesForHref(mine, href)) {
    const wait = quietNight(p.id) ? later : null;
    deliveries.push({
      ...base,
      userId: p.id,
      channel: "push",
      status: "en_attente",
      notificationId: noticeId,
      pushSubscriptionId: s.id,
      payload: {
        body: m.body || m.subject,
        href,
        kind,
        ...(quiet(p.id) ? { quiet: true } : {}),
        ...(n.sansSon?.has(p.id) ? { sansSon: true } : {}),
        ...(wait ? { night: true } : grouped ? { grouped: true } : {}),
      },
      nextAttemptAt: wait ?? grouped,
      title: (m.subject || title).slice(0, 200),
    });
    res.push++;
  }
}

/** Prestataire simulé : rien ne part. */
export async function parSms({ n, base, deliveries, res }: Envoi, { p, vars }: Personne, phone: string) {
  const sms = activeSmsProvider();
  const m = renderFor("sms", tpl("sms") ?? (n.sms ? { subject: "", body: n.sms } : DEFAULT_TEMPLATES.sms), vars);
  const r = await sms.send(phone, m.body);
  deliveries.push({
    ...base,
    userId: p.id,
    channel: "sms",
    status: r.status,
    target: maskPhone(phone),
    provider: sms.code,
    error: r.error,
    sentAt: r.status === "echec" ? null : new Date(),
  });
  res.sms++;
}
