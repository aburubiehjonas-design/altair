/**
 * Vidéos Facebook relues après l'envoi (tour 82). Facebook accepte la vidéo, puis la prépare plusieurs minutes : refusée à ce
 * moment-là (définition trop basse, format illisible), elle n'apparaît jamais sur la page, et ALTAIR la disait « publiée ».
 */
import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { chacun } from "@/lib/ops/chacun";
import { organisationOuverte } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { notify } from "@/lib/services/core/feedback";
import { inchangee } from "@/lib/services/marketing/social";
import { P } from "@/lib/services/marketing/social-commun";
import { activeConnection } from "@/lib/services/marketing/social-connexion";
import { marketingManagers } from "@/lib/services/marketing/social-envoi";
import { MetaError, facebookVideoStatus, type MetaFetcher } from "@/lib/social/meta";

/** Au-delà, Facebook n'a plus rien à dire, et ALTAIR ne garde plus la vidéo pour la renvoyer. */
const FOLLOW_MS = 2 * 86_400_000;
const EVERY_MS = 5 * 60_000;
const PER_PASS = 30;

export const refusedVideo = (reason: string | null) =>
  `Facebook : vidéo refusée pendant sa préparation${reason ? ` (${reason.replace(/[.\s]+$/, "")})` : ""}. Elle n'est pas visible sur la page : exportez-la de nouveau en MP4 1080p, puis programmez-la.`;

export async function recheckFacebookVideos(
  now: Date = new Date(),
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
): Promise<{ checked: number; refused: number }> {
  const out = { checked: 0, refused: 0 };
  const lastRead = sql`${P.external}->'facebook'->>'at'`;
  const rows = await dbx
    .select({
      id: P.id,
      organizationId: P.organizationId,
      establishmentId: P.establishmentId,
      networks: P.networks,
      external: P.external,
      lastError: P.lastError,
      updatedAt: P.updatedAt,
    })
    .from(P)
    .where(
      and(
        eq(P.kind, "reel"),
        inArray(P.status, ["publie", "partiel"]),
        gte(P.publishedAt, new Date(now.getTime() - FOLLOW_MS)),
        sql`${P.external}->'facebook'->>'id' IS NOT NULL AND ${P.external}->'facebook'->>'prete' IS NULL`,
        sql`(${lastRead} IS NULL OR ${lastRead} < ${new Date(now.getTime() - EVERY_MS).toISOString()})`,
        organisationOuverte(P.organizationId),
      ),
    )
    .orderBy(sql`${lastRead} ASC NULLS FIRST`, asc(P.id))
    .limit(PER_PASS);
  const suite = chacun("vidéos Facebook");
  for (const p of rows)
    await suite.essayer(
      `publication ${p.id}`,
      async () => {
        const conn = await activeConnection(p.organizationId, p.establishmentId, dbx);
        const video = p.external.facebook!;
        // Relancée ou modifiée pendant la lecture : sa nouvelle version reste.
        const same = and(eq(P.id, p.id), inArray(P.status, ["publie", "partiel"]), inchangee(p.updatedAt));
        let st: Awaited<ReturnType<typeof facebookVideoStatus>> = null;
        if (conn)
          try {
            st = await facebookVideoStatus(conn, video.id, fetcher);
            out.checked++;
          } catch (e) {
            // Vidéo supprimée par le restaurant, ou Meta en panne : rien ne prouve un refus.
            if (!(e instanceof MetaError)) throw e;
          }
        if (st?.state !== "error") {
          const facebook = { ...video, at: now.toISOString(), ...(st?.state === "ready" ? { prete: true } : {}) };
          await dbx
            .update(P)
            .set({ external: { ...p.external, facebook } })
            .where(same);
          return;
        }
        const { facebook: _refused, ...external } = p.external;
        const visible = p.networks.some((n) => external[n]);
        const message = refusedVideo(st.reason);
        const done = await dbx.transaction(async (tx) => {
          const [row] = await tx
            .update(P)
            .set({
              external,
              status: visible ? "partiel" : "echec",
              lastError: [p.lastError, message].filter(Boolean).join(" · "),
              ...(visible ? {} : { publishedAt: null }),
              updatedAt: now,
            })
            .where(same)
            .returning({ id: P.id, status: P.status });
          if (!row) return false;
          await writeAudit(tx, {
            organizationId: p.organizationId,
            userId: null,
            action: "social.video_refused",
            entityType: "social_post",
            entityId: p.id,
            after: { status: row.status, networks: p.networks.filter((n) => external[n]), errors: [message] },
          });
          await notify(tx, p.organizationId, await marketingManagers(p.organizationId, p.establishmentId, tx), {
            kind: "social_echec",
            establishmentId: p.establishmentId,
            title: "Vidéo refusée par Facebook après l'envoi",
            body: message,
            href: `/reseaux-sociaux/${p.id}`,
          });
          return true;
        });
        if (done) out.refused++;
      },
      p.establishmentId,
    );
  suite.conclure();
  return out;
}
