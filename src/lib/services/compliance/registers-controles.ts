import { and, eq, isNotNull, lte, or, inArray, desc, isNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { TOPICS, topicOf, proposedNextDue, topicKey } from "@/lib/admin/registers";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { SERIES_PREFIX, baseCode } from "@/lib/business-docs/checklist";
import { todayParis } from "@/lib/web/scope";

/** Lignes de la liste des pièces (Documents) qui alimentent chaque type de contrôle. */
const CONTROL_BY_CHECKLIST = new Map(
  TOPICS.controle.filter((t) => t.checklistCode).map((t) => [t.checklistCode!, t.code]),
);

/**
 * Contrôles remplis tout seuls depuis Documents : chaque rapport daté (date d'émission) d'une ligne « Sécurité et
 * contrôles », de la dératisation, des analyses ou de la catégorie « Contrôles réglementaires » devient une ligne du
 * registre. Le rapport de l'année suivante remplace le fichier du même document : il ajoute une ligne et garde l'ancienne.
 * Une date ou un organisme corrigé dans Documents corrige la ligne. Une ligne annulée ne revient que si la date change.
 * Un contrôle déjà noté à la main à la même date reçoit son rapport : une seule ligne par passage (C06-054). Ce que le document
 * ne dit pas (organisme, date d'expiration) n'efface jamais ce qui a été noté.
 * Renvoie le nombre de lignes créées ou corrigées.
 */
export async function syncControlsFromDocuments(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  today = todayParis(),
): Promise<number> {
  assertPermission(ctx, "compliance.manage");
  return syncControls(ctx, establishmentId, dbx, today);
}

/**
 * Rapport déposé ou redaté : sa ligne s'écrit tout de suite, sans attendre l'ouverture du registre. Sinon l'accueil et la
 * cloche annonçaient encore « à refaire » un contrôle dont le nouveau rapport venait d'être rangé (C06-136).
 */
export async function noteDepositedControls(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  /** Le document juste avant sa correction. */
  before?: DocumentBefore,
): Promise<number> {
  assertPermission(ctx, "documents.manage");
  return syncControls(ctx, establishmentId, dbx, todayParis(), before);
}

/** Ce que disait un document avant d'être corrigé : la ligne du registre l'avait repris. */
export type DocumentBefore = { documentId: string; party: string | null; expiresOn: string | null };

async function syncControls(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB,
  today: string,
  before?: DocumentBefore,
): Promise<number> {
  await requireEstablishment(ctx, establishmentId, dbx);
  const bd = schema.businessDocuments;
  const docs = await dbx
    .select({
      id: bd.id,
      title: bd.title,
      category: bd.category,
      checklistCode: bd.checklistCode,
      party: bd.party,
      issuedOn: bd.issuedOn,
      expiresOn: bd.expiresOn,
      fileVersion: bd.fileVersion,
    })
    .from(bd)
    .where(
      and(
        eq(bd.organizationId, ctx.organizationId),
        eq(bd.establishmentId, establishmentId),
        isNotNull(bd.issuedOn),
        // Un contrôle daté du futur est une faute de frappe : il rendrait le contrôle « À jour » à tort (C06-073).
        lte(bd.issuedOn, today),
        or(
          eq(bd.category, "controle"),
          inArray(
            bd.checklistCode,
            [...CONTROL_BY_CHECKLIST.keys()].flatMap((c) => [c, `${SERIES_PREFIX}${c}`]),
          ),
        ),
      ),
    );
  if (!docs.length) return 0;
  const r = schema.registerEntries;
  // Le registre d'accessibilité n'est pas un contrôle daté : il reste dans Documents.
  const wanted = docs
    // Un rapport « ajouté à côté » (code en série) est le même contrôle que le premier (C06-072).
    .map((d) => ({ ...d, code: baseCode(d.checklistCode) }))
    .filter((d) => d.code !== "accessibilite" && d.code !== "registre_securite")
    .map((d) => {
      const topic = (d.code && CONTROL_BY_CHECKLIST.get(d.code)) || "autre";
      const performedOn = d.issuedOn!;
      return {
        documentId: d.id,
        version: d.fileVersion ?? 1,
        /** Valeurs déduites, pas lues dans le document. */
        guessed: { organism: !d.party, nextDueOn: !(d.expiresOn && d.expiresOn >= performedOn) },
        line: {
          topic,
          title: topic === "autre" ? d.title : topicOf("controle", topic)!.label,
          organism: d.party,
          performedOn,
          nextDueOn:
            d.expiresOn && d.expiresOn >= performedOn ? d.expiresOn : proposedNextDue("controle", topic, performedOn),
        },
      };
    });
  // Échéance ou organisme effacé du document : la ligne le tenait de lui et ne se corrige nulle part ailleurs. Une date mal tapée
  // puis effacée restait rappelée pour toujours (C06-374).
  const erased = (w: (typeof wanted)[number], k: "organism" | "nextDueOn", value: string | null) =>
    w.guessed[k] &&
    !!value &&
    before?.documentId === w.documentId &&
    value === (k === "organism" ? before.party : before.expiresOn);
  // Date du rapport corrigée : l'organisme et la prochaine date notés à la main restent, le document ne les dit pas (C06-340).
  const redated = (w: (typeof wanted)[number], last: (typeof wanted)[number]["line"]) => {
    const { line, guessed } = w;
    const chosen = last.nextDueOn !== proposedNextDue("controle", last.topic, last.performedOn);
    const kept =
      guessed.nextDueOn &&
      chosen &&
      last.nextDueOn &&
      last.nextDueOn >= line.performedOn &&
      !erased(w, "nextDueOn", last.nextDueOn);
    return {
      ...line,
      organism: guessed.organism && !erased(w, "organism", last.organism) ? last.organism : line.organism,
      nextDueOn: kept ? last.nextDueOn : line.nextDueOn,
    };
  };
  const read = async (tx: Pick<DB, "select">) => {
    const rows = await tx
      .select({
        id: r.id,
        ref: r.sourceRef,
        topic: r.topic,
        title: r.title,
        organism: r.organism,
        performedOn: r.performedOn,
        nextDueOn: r.nextDueOn,
        result: r.result,
        observations: r.observations,
        cancelledAt: r.cancelledAt,
      })
      .from(r)
      .where(
        and(
          eq(r.organizationId, ctx.organizationId),
          eq(r.kind, "controle"),
          eq(r.source, "document"),
          isNotNull(r.sourceRef),
        ),
      )
      .orderBy(desc(r.performedOn), desc(r.createdAt));
    // Référence : « document », puis « document#version du fichier#date » pour chaque ligne suivante du même document.
    const byDocument = new Map<string, ((typeof rows)[number] & { version: number })[]>();
    for (const x of rows) {
      const [id, version] = x.ref!.split("#") as [string, string | undefined];
      const l = byDocument.get(id) ?? [];
      l.push({ ...x, version: Number(version ?? 1) });
      byDocument.set(id, l);
    }
    return wanted.flatMap((w) => {
      const { line } = w;
      const lines = byDocument.get(w.documentId) ?? [];
      if (!lines.length) return { ...w, ref: w.documentId, fix: null };
      const same = lines.find((x) => x.performedOn === line.performedOn);
      if (same) {
        const kept = {
          ...line,
          organism: w.guessed.organism && !erased(w, "organism", same.organism) ? same.organism : line.organism,
          // Ligne rangée jusque-là sous le mauvais contrôle : elle n'avait pas d'échéance proposée.
          nextDueOn:
            w.guessed.nextDueOn &&
            (same.nextDueOn || same.topic === line.topic) &&
            !erased(w, "nextDueOn", same.nextDueOn)
              ? same.nextDueOn
              : line.nextDueOn,
        };
        const changed = (Object.keys(kept) as (keyof typeof kept)[]).some((k) => same[k] !== kept[k]);
        return changed && !same.cancelledAt ? { ...w, line: kept, ref: null, fix: same } : [];
      }
      const last = lines.find((x) => !x.cancelledAt);
      const renewed = !last || (w.version > last.version && line.performedOn > last.performedOn);
      return renewed
        ? { ...w, ref: `${w.documentId}#${w.version}#${line.performedOn}`, fix: null }
        : { ...w, line: redated(w, last), ref: null, fix: last };
    });
  };
  if (!(await read(dbx)).length) return 0;
  return dbx.transaction(async (tx) => {
    // Deux pages ouvertes en même temps : la seconde relit après la première.
    await unSeulGeste(tx, `registre-documents:${establishmentId}`);
    let created = 0;
    const fixed: { id: string; before: string; after: string }[] = [];
    const joined: string[] = [];
    const typedThatDay = async (line: { topic: string; title: string; performedOn: string }) =>
      (
        await tx
          .select()
          .from(r)
          .where(
            and(
              eq(r.organizationId, ctx.organizationId),
              eq(r.establishmentId, establishmentId),
              eq(r.kind, "controle"),
              eq(r.topic, line.topic),
              eq(r.performedOn, line.performedOn),
              eq(r.source, "saisie"),
              isNull(r.documentId),
              isNull(r.cancelledAt),
            ),
          )
          .orderBy(desc(r.createdAt))
      ).find((x) => topicKey(x) === topicKey(line));
    for (const { documentId, line, ref, fix, guessed } of await read(tx)) {
      const typed = await typedThatDay(line);
      if (fix) {
        await tx.update(r).set(line).where(eq(r.id, fix.id));
        fixed.push({ id: fix.id, before: fix.performedOn, after: line.performedOn });
        // La date corrigée est celle d'un passage déjà noté à la main : une seule ligne, comme au dépôt (C06-341).
        if (typed && !fix.result && fix.performedOn !== line.performedOn) {
          await tx
            .update(r)
            .set({
              organism: guessed.organism ? (typed.organism ?? line.organism) : line.organism,
              nextDueOn: guessed.nextDueOn ? typed.nextDueOn : line.nextDueOn,
              result: typed.result,
              observations: [fix.observations, typed.observations].filter(Boolean).join("\n") || null,
            })
            .where(eq(r.id, fix.id));
          await tx
            .update(r)
            .set({
              cancelledAt: new Date(),
              cancelledBy: ctx.userId,
              cancelReason: "Réuni avec le rapport du même jour",
            })
            .where(eq(r.id, typed.id));
          joined.push(typed.id);
        }
        continue;
      }
      if (typed) {
        await tx
          .update(r)
          .set({
            documentId,
            source: "document",
            sourceRef: ref,
            organism: guessed.organism ? typed.organism : line.organism,
            nextDueOn: guessed.nextDueOn ? typed.nextDueOn : line.nextDueOn,
          })
          .where(eq(r.id, typed.id));
        joined.push(typed.id);
        continue;
      }
      const ins = await tx
        .insert(r)
        .values({
          ...line,
          organizationId: ctx.organizationId,
          establishmentId,
          kind: "controle",
          documentId,
          source: "document",
          sourceRef: ref,
          createdBy: ctx.userId,
        })
        .onConflictDoNothing()
        .returning({ id: r.id });
      created += ins.length;
    }
    if (created || fixed.length || joined.length)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "register.sync_documents",
        entityType: "establishment",
        entityId: establishmentId,
        after: { created, ...(fixed.length ? { fixed } : {}), ...(joined.length ? { joined } : {}) },
      });
    return created + fixed.length + joined.length;
  });
}
