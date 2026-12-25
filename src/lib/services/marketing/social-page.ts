import { estAdresseMail } from "@/lib/format/adresse-mail";
import { z } from "zod";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";

import { isHHMM } from "@/lib/social/rules";
import { type PageHours, type MetaFetcher, updatePageInfo } from "@/lib/social/meta";
import { type Day, type WeekHours, DAYS, DAY_LABELS } from "@/lib/google/fiche-edit";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { SocialError } from "@/lib/services/marketing/social-commun";
import { requireConnection, metaMessage, activeConnection } from "@/lib/services/marketing/social-connexion";

const pageSchema = z.object({
  about: z.string().trim().max(255, "À propos : 255 caractères au plus"),
  phone: z
    .string()
    .trim()
    .max(40, "Téléphone trop long")
    .refine((v) => !v || /^[+\d][\d .()-]{5,}$/.test(v), "Numéro de téléphone mal écrit (ex. 06 12 34 56 78)."),
  website: z
    .string()
    .trim()
    .max(300)
    .refine(
      (v) => !v || (v.length <= 300 && /^https?:\/\/[^\s]+\.[^\s]+$/.test(v)),
      "Site : adresse complète (https://…)",
    ),
  email: z
    .string()
    .trim()
    .max(120)
    .refine((v) => !v || estAdresseMail(v, 120), "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr)."),
  hours: z.record(z.string(), z.string()).optional(),
});
export type PageInput = z.input<typeof pageSchema>;

/** Horaires « mar. 12:00-14:30 19:00-22:30 » saisis jour par jour → clés de la page Facebook. Jour vide = fermé. */
export function pageHoursFrom(days: Record<string, string>): PageHours {
  const out: PageHours = {};
  for (const [day, raw] of Object.entries(days)) {
    if (!/^(mon|tue|wed|thu|fri|sat|sun)$/.test(day)) continue;
    const ranges = raw.trim()
      ? raw
          .trim()
          .split(/[\s,;]+/)
          .filter(Boolean)
      : [];
    if (ranges.length > 2) throw new SocialError("Deux plages horaires par jour au plus.");
    ranges.forEach((r, i) => {
      const m = /^(\d{1,2})[:h](\d{2})-(\d{1,2})[:h](\d{2})$/.exec(r);
      if (!m) throw new SocialError(`Horaire « ${r} » : écrivez par exemple 12:00-14:30.`);
      const open = `${m[1]!.padStart(2, "0")}:${m[2]}`,
        close = `${m[3]!.padStart(2, "0")}:${m[4]}`;
      if (!isHHMM(open) || !isHHMM(close)) throw new SocialError(`Horaire « ${r} » invalide.`);
      out[`${day}_${i + 1}_open`] = open;
      out[`${day}_${i + 1}_close`] = close;
    });
  }
  return out;
}

/** Modifie les infos de la page Facebook (droit marketing.manage), avec trace. */
export async function saveFacebookPage(
  ctx: AccessContext,
  establishmentId: string,
  input: PageInput,
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  assertPermission(ctx, "marketing.manage");
  const conn = await requireConnection(ctx, establishmentId, dbx);
  const v = pageSchema.parse(input);
  try {
    await updatePageInfo(
      conn,
      { about: v.about, phone: v.phone, website: v.website, email: v.email, ...(v.hours ? { hours: v.hours } : {}) },
      fetcher,
    );
  } catch (err) {
    throw metaMessage(err);
  }
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "social.page_update",
    entityType: "integration",
    entityId: establishmentId,
    after: { about: v.about, phone: v.phone, website: v.website, email: v.email, hours: v.hours ?? null },
  });
}

/** Jours Google → préfixes des clés d'horaires de la page Facebook. */
const FB_DAY: Record<Day, string> = {
  MONDAY: "mon",
  TUESDAY: "tue",
  WEDNESDAY: "wed",
  THURSDAY: "thu",
  FRIDAY: "fri",
  SATURDAY: "sat",
  SUNDAY: "sun",
};

/** Horaires de la fiche Google → horaires de la page Facebook (deux plages par jour au plus, comme Facebook). */
export function pageHoursFromWeek(week: WeekHours): PageHours {
  const out: PageHours = {};
  for (const d of DAYS) {
    const slots = week[d] ?? [];
    if (slots.length > 2) throw new SocialError(`${DAY_LABELS[d]} : Facebook n'accepte que deux plages par jour.`);
    slots.forEach((sl, i) => {
      if (!isHHMM(sl.open) || !isHHMM(sl.close)) throw new SocialError(`${DAY_LABELS[d]} : horaire invalide.`);
      out[`${FB_DAY[d]}_${i + 1}_open`] = sl.open;
      out[`${FB_DAY[d]}_${i + 1}_close`] = sl.close;
    });
  }
  return out;
}

/**
 * Horaires saisis une seule fois (v0.635, audit MKX-12) : les horaires envoyés à la fiche Google partent aussi sur la page
 * Facebook reliée. Seuls les horaires sont envoyés (le reste de la page n'est pas touché). `sent: false` avec la raison
 * quand Facebook n'est pas relié ; une erreur Facebook remonte en SocialError (Google reste à jour).
 */
export async function syncFacebookHours(
  ctx: AccessContext,
  establishmentId: string,
  week: WeekHours,
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
): Promise<{ sent: boolean; reason?: string }> {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const conn = await activeConnection(ctx.organizationId, e.id, dbx, fetcher);
  if (!conn) return { sent: false, reason: "page Facebook non reliée" };
  const hours = pageHoursFromWeek(week);
  try {
    await updatePageInfo(conn, { hours }, fetcher);
  } catch (err) {
    throw metaMessage(err);
  }
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "social.page_hours_sync",
    entityType: "integration",
    entityId: establishmentId,
    after: { hours, source: "fiche Google" },
  });
  return { sent: true };
}
