/**
 * Pointeuse (module « Pointeuse », phase 4) : borne partagée où chaque salarié pointe en signant (code PIN retiré, v0.598),
 * présences du jour, écarts avec le planning, corrections tracées et report des heures dans le planning.
 * L'heure d'un pointage en ligne est celle du serveur ; hors ligne, celle de l'appareil, marquée « à valider ».
 */
import { z } from "zod";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { punchSchema, loadPuncher, ClockError, record } from "@/lib/services/team/clock-commun";
import { punchPhoto, punchSignature, readPhotoMode, photoDrawn } from "@/lib/services/team/clock-preuves";

/** Pointage à la borne : signature obligatoire (photo selon le réglage), heure du serveur. Plus de code PIN (RHP-11, v0.598). */
export async function punch(
  ctx: AccessContext,
  input: z.input<typeof punchSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  photo: Uint8Array | null = null,
  extra: { signature?: Uint8Array | null; mealTaken?: boolean | null } = {},
) {
  assertPermission(ctx, "clock.kiosk");
  const v = punchSchema.parse(input);
  const shot = punchPhoto(photo);
  const sign = punchSignature(extra.signature);
  const e = await loadPuncher(ctx, v.employeeId, v.establishmentId, now, dbx);
  // Sans code (borne « shifts du jour », v0.176) : la signature fait preuve. La photo dépend du réglage de l'établissement
  // (v0.412, audit RH-002) : la CNIL juge excessive une photo systématique, elle n'est exigée qu'en mode « toujours ».
  // A-28 (v0.560) : en mode « hasard », le serveur refait le tirage ; une photo tirée mais absente (caméra en panne,
  // tablette modifiée) n'empêche pas de pointer mais reste écrite dans le journal du pointage.
  let photoMissing = false;
  if (!sign) throw new ClockError("Signature obligatoire pour pointer.");
  const mode = await readPhotoMode(ctx.organizationId, v.establishmentId, dbx);
  if (!shot && mode === "toujours") throw new ClockError("Photo obligatoire pour pointer dans cet établissement.");
  if (!shot && mode === "hasard")
    photoMissing = await photoDrawn(ctx.organizationId, v.establishmentId, e.id, v.kind, dbx);
  const r = await record(
    ctx,
    e,
    v.establishmentId,
    v.kind,
    now,
    dbx,
    "borne",
    { signature: sign, photo: shot, photoMissing },
    null,
    v.kind === "out" && typeof extra.mealTaken === "boolean" ? extra.mealTaken : null,
  );
  return { ...r, photo: !!shot, signature: !!sign };
}
