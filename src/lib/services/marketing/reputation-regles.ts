import { and, eq, inArray, isNull } from "drizzle-orm";
import { schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import {
  type ReplyAction,
  levelOf,
  type Level,
  reviewAlertsEnabled,
  IMMEDIATE_WINDOW_DAYS,
  sourceLabel,
} from "@/lib/reputation/rules";
import { notify } from "@/lib/services/core/feedback";
import { nightWait, mailWanted } from "@/lib/services/core/notification-center";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { reputationPolicyFor, reviewRecipients, isValidAssignee } from "@/lib/services/marketing/reputation-policy";
import {
  type Tx,
  type Inserted,
  V,
  minusDays,
  sensitiveReviews,
  orgIsDemo,
  markAlerted,
  ALERT_ROLES,
  ddmm,
  replyNote,
  sensitiveMessage,
} from "@/lib/services/marketing/reputation-commun";

/** Règle de la note, recopiée sur chaque avis. */
async function markRules(
  tx: Tx,
  organizationId: string,
  actions: Map<string, ReplyAction>,
  rows: readonly Inserted[],
  actionFor: (rating: Inserted["rating"]) => ReplyAction,
) {
  const byAction = new Map<ReplyAction, string[]>();
  for (const r of rows) {
    const a = actionFor(r.rating);
    actions.set(r.id, a);
    byAction.set(a, [...(byAction.get(a) ?? []), r.id]);
  }
  for (const [a, ids] of byAction)
    await tx
      .update(V)
      .set({ ruleAction: a })
      .where(and(eq(V.organizationId, organizationId), inArray(V.id, ids)));
}

/**
 * Applique la règle de la note à des avis tout juste insérés (dans la transaction de saisie ou d'import) : action recopiée dans
 * `rule_action` ; pour un avis récent (moins de 7 jours), alerte immédiate (cloche aux propriétaires et à la direction, e-mail
 * si demandé, boîte active et organisation réelle) ou transmission (responsable désigné, sinon les gérants de l'établissement).
 * La personne qui saisit n'est pas prévenue elle-même (K-151) ; `actorId` null (synchronisation Google) : tout le monde est prévenu.
 * Rien n'est envoyé au client ; la publication automatique (v0.132) est décidée à part (review-autopublish).
 */
export async function applyReviewRules(
  tx: Tx,
  ctx: AccessContext,
  establishmentId: string,
  rows: Inserted[],
  today: string,
  mode: "single" | "import",
  opts: { actorId?: string | null } = {},
) {
  const actorId = opts.actorId === undefined ? ctx.userId : opts.actorId;
  const out = {
    actions: new Map<string, ReplyAction>(),
    notified: 0,
    emailed: 0,
    alerted: 0,
    /** Avis dits par une alerte : la réponse retenue du même avis n'en envoie pas une seconde (C16-299). */
    told: [] as string[],
    assigned: 0,
    assignedTo: null as string | null,
  };
  if (!rows.length) return out;
  const policy = (await reputationPolicyFor(ctx, [establishmentId], tx)).get(establishmentId)!;
  await markRules(
    tx,
    ctx.organizationId,
    out.actions,
    rows,
    (rating) => policy.levels[Number(levelOf(rating)) as Level].action,
  );
  if (!reviewAlertsEnabled()) return out;
  const since = minusDays(today, IMMEDIATE_WINDOW_DAYS);
  const recent = rows.filter((r) => r.reviewedOn >= since && r.reviewedOn <= today);
  const toAlert = recent.filter((r) => out.actions.get(r.id) === "alerte");
  const toPass = recent.filter((r) => out.actions.get(r.id) === "transmettre");
  // Sujet sensible (v0.698) : un avis qui parle d'hygiène, d'intoxication, d'allergie, de facturation… alerte tout de suite,
  // même si la règle de sa note ne le prévoit pas ; à toute note et dans toutes les langues (C21-233).
  const sensitive = await sensitiveReviews(
    tx,
    ctx.organizationId,
    recent.filter((r) => out.actions.get(r.id) !== "alerte").map((r) => r.id),
  );
  if (!toAlert.length && !toPass.length && !sensitive.length) return out;
  const [est] = await tx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, establishmentId));
  const estName = est?.name ?? "établissement";
  const label = (xs: Inserted[]) => (new Set(xs.map((x) => x.rating)).size === 1 ? `${xs[0]!.rating} ★` : "négatifs");
  const listHref = `/reputation?${new URLSearchParams({ e: establishmentId, f: "a_repondre" })}`;

  // E-mail : seulement si demandé, organisation réelle et boîte d'envoi active (sinon : cloche seulement).
  const mail = async (
    people: { id: string; email: string; displayName: string }[],
    m: { title: string; what: string; href: string; note: string },
  ): Promise<number> => {
    if (!policy.emailAlerts || !people.length || (await orgIsDemo(ctx.organizationId, tx))) return 0;
    const cfg = await activeMailConfig(ctx.organizationId, tx);
    if (!cfg) return 0;
    const wait = await nightWait(tx, ctx.organizationId, "avis_alerte");
    const wanted = await mailWanted(
      tx,
      ctx.organizationId,
      "avis_alerte",
      people.map((p) => p.id),
    );
    let sent = 0;
    for (const p of people.filter((x) => wanted.has(x.id))) {
      const ok = await enqueueMail(
        tx,
        ctx.organizationId,
        {
          kind: "avis_alerte",
          to: p.email,
          notBefore: wait(p.id),
          subject: m.title,
          text: `Bonjour ${p.displayName.split(" ")[0] ?? p.displayName},\n\n${m.what}\nÀ consulter et à traiter : ${cfg.appUrl}${m.href}\n\n${m.note}\n\nModifier vos réponses par note : ${cfg.appUrl}/reputation/reponses\nNe plus recevoir ces e-mails : ${cfg.appUrl}/notifications/preferences\n\n${cfg.senderName}`,
        },
        cfg,
      );
      if (ok) sent++;
    }
    return sent;
  };

  if (toAlert.length) {
    // Idempotent : une alerte n'est posée qu'une fois par avis.
    const alerted = await markAlerted(tx, toAlert);
    out.alerted = alerted.length;
    if (alerted.length) {
      const people = (await reviewRecipients(tx, ctx.organizationId, establishmentId, ALERT_ROLES)).filter(
        (p) => p.id !== actorId,
      );
      const one = alerted.length === 1 && mode === "single" ? alerted[0]! : null;
      const title = one
        ? `Avis ${one.rating} ★ reçu : ${estName}`
        : `${alerted.length} avis ${label(alerted)} ${alerted.length > 1 ? "importés" : "importé"} : ${estName}`;
      await notify(
        tx,
        ctx.organizationId,
        people.map((p) => p.id),
        {
          kind: "avis_alerte",
          title,
          body: one
            ? `${sourceLabel(one.source)} · ${ddmm(one.reviewedOn)} · alerte immédiate (règle ${one.rating} ★)`
            : "Alerte immédiate (règles de réponse) : avis récents à traiter.",
          href: one ? `/reputation/${one.id}` : listHref,
        },
      );
      out.notified += people.length;
      if (people.length) out.told.push(...alerted.map((r) => r.id));
      const publishNote = await replyNote(tx, ctx.organizationId, establishmentId, alerted);
      out.emailed += await mail(people, {
        title,
        // Minimisation : ni le texte de l'avis ni son auteur dans l'e-mail.
        what: one
          ? `Un avis ${one.rating} ★ (${sourceLabel(one.source)}, ${one.reviewedOn.split("-").reverse().join("/")}) vient d'être enregistré pour ${estName}.`
          : `${alerted.length} avis ${label(alerted)} récents viennent d'être importés pour ${estName}.`,
        href: one ? `/reputation/${one.id}` : listHref,
        note: publishNote,
      });
    }
  }

  if (sensitive.length) {
    const hit = await markAlerted(tx, sensitive);
    if (hit.length) {
      const people = (await reviewRecipients(tx, ctx.organizationId, establishmentId, ALERT_ROLES)).filter(
        (p) => p.id !== actorId,
      );
      const message = sensitiveMessage(hit, estName, listHref);
      await notify(
        tx,
        ctx.organizationId,
        people.map((p) => p.id),
        message.notice,
      );
      // Un 1 ★ « plat froid » envoyait un e-mail, une intoxication notée 2 ★ non. Le sujet repéré ne sort pas d'ALTAIR.
      out.emailed += await mail(people, message.mail);
      out.alerted += hit.length;
      if (people.length) out.told.push(...hit.map((x) => x.id));
      out.notified += people.length;
    }
  }

  if (toPass.length) {
    const target =
      policy.escalateTo && (await isValidAssignee(tx, ctx.organizationId, establishmentId, policy.escalateTo))
        ? policy.escalateTo
        : null;
    let people: string[];
    if (target) {
      const set = await tx
        .update(V)
        .set({ assignedTo: target, assignedAt: new Date(), assignedBy: null })
        .where(
          and(
            inArray(
              V.id,
              toPass.map((r) => r.id),
            ),
            isNull(V.assignedTo),
          ),
        )
        .returning({ id: V.id });
      out.assigned = set.length;
      out.assignedTo = set.length ? target : null;
      people = [target];
    } else {
      let managers = await reviewRecipients(tx, ctx.organizationId, establishmentId, ["manager"]);
      if (!managers.length)
        managers = await reviewRecipients(tx, ctx.organizationId, establishmentId, ["owner", "director"]);
      people = managers.map((m) => m.id);
    }
    people = people.filter((u) => u !== actorId);
    const one = toPass.length === 1 && mode === "single" ? toPass[0]! : null;
    await notify(tx, ctx.organizationId, people, {
      kind: "avis_transmis",
      title: one
        ? `Avis ${one.rating} ★ ${target ? "transmis" : "à prendre en charge"} : ${estName}`
        : `${toPass.length} avis ${label(toPass)} ${target ? "transmis" : "à prendre en charge"} : ${estName}`,
      body: one
        ? `${sourceLabel(one.source)} · ${ddmm(one.reviewedOn)} · ${target ? "transmis à vous" : "à prendre en charge"} (règle ${one.rating} ★)`
        : "Transmission (règles de réponse) : avis récents à traiter.",
      href: one ? `/reputation/${one.id}` : listHref,
    });
    out.notified += people.length;
  }
  return out;
}
