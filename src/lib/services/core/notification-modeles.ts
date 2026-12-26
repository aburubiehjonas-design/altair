import { eq, and } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import {
  CATEGORIES,
  DEFAULT_TEMPLATES,
  TEMPLATE_LIMITS,
  unknownVars,
  type TemplateChannel,
} from "@/lib/notify/catalog";
import { writeAudit } from "@/lib/services/core/audit";
import { requireAllEstablishments } from "@/lib/services/core/scope";
import { T, NotificationError } from "@/lib/services/core/notification-commun";

/* ──────────────── Modèles (organisation) ──────────────── */

export const TEMPLATE_PERMISSION = "members.manage" as const;

export async function listTemplates(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, TEMPLATE_PERMISSION);
  const rows = await dbx.select().from(T).where(eq(T.organizationId, ctx.organizationId));
  return CATEGORIES.map((c) => ({
    code: c.code,
    label: c.label,
    channels: (["email", "push", "sms"] as const)
      .filter((ch) => c.channels[ch].mode === "choice" || c.channels[ch].mode === "always")
      .map((ch) => {
        const r = rows.find((x) => x.category === c.code && x.channel === ch);
        return {
          channel: ch,
          custom: !!r,
          subject: r?.subject ?? DEFAULT_TEMPLATES[ch].subject,
          body: r?.body ?? DEFAULT_TEMPLATES[ch].body,
          updatedAt: r?.updatedAt ?? null,
          limits: TEMPLATE_LIMITS[ch],
        };
      }),
  }));
}

const templateSchema = z.object({
  category: z.string().max(40),
  channel: z.enum(["email", "push", "sms"]),
  subject: z.string().max(200).default(""),
  body: z.string().trim().min(1, "Le texte est vide.").max(5000),
});

export async function saveTemplate(ctx: AccessContext, input: z.input<typeof templateSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, TEMPLATE_PERMISSION);
  const v = templateSchema.parse(input);
  await requireAllEstablishments(ctx, dbx);
  if (!CATEGORIES.some((c) => c.code === v.category)) throw new NotificationError("Sujet inconnu.");
  const lim = TEMPLATE_LIMITS[v.channel];
  const subject = lim.subject ? v.subject.trim() : "";
  if (subject.length > lim.subject || v.body.length > lim.body)
    throw new NotificationError(`Texte trop long pour ce canal (${lim.body} caractères au plus).`);
  if (v.channel === "email" && !subject) throw new NotificationError("L'objet de l'e-mail est vide.");
  const bad = unknownVars(`${subject} ${v.body}`);
  if (bad.length) throw new NotificationError(`Variable inconnue : {{${bad[0]}}}.`);
  await dbx.transaction(async (tx) => {
    await tx
      .insert(T)
      .values({
        organizationId: ctx.organizationId,
        category: v.category,
        channel: v.channel,
        subject,
        body: v.body,
        updatedBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: [T.organizationId, T.category, T.channel],
        set: { subject, body: v.body, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.template_save",
      entityType: "notification_template",
      after: { category: v.category, channel: v.channel },
    });
  });
}

export async function resetTemplate(
  ctx: AccessContext,
  category: string,
  channel: TemplateChannel,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, TEMPLATE_PERMISSION);
  await requireAllEstablishments(ctx, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .delete(T)
      .where(and(eq(T.organizationId, ctx.organizationId), eq(T.category, category), eq(T.channel, channel)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.template_reset",
      entityType: "notification_template",
      after: { category, channel },
    });
  });
}
