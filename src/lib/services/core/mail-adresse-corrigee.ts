/**
 * Adresse corrigée sur une fiche pendant qu'un e-mail attend son départ (nuit, boîte coupée, nouvel essai) : il partait quand
 * même à l'ancienne adresse, souvent celle d'un inconnu quand elle avait été mal tapée (audit 360°, chantier 16, C16-335 et
 * C16-336). Il suit la nouvelle adresse, ou ne part pas quand il n'y en a plus. Une adresse encore utilisée par une autre
 * fiche du même genre n'est jamais touchée. Le compte de connexion a sa propre règle (`redirectWaitingAlerts`, account.ts).
 */
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { orderMailboxes } from "@/lib/purchasing/order-mailboxes";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const O = schema.emailOutbox;

export const NO_ADDRESS = "Adresse retirée de la fiche avant l'envoi : cet e-mail n'est pas parti.";
const clean = (email: string | null | undefined) => email?.trim().toLowerCase() || null;

/** E-mails encore en file pour cette adresse : redirigés, ou arrêtés sans nouvelle adresse. */
const moveWaiting = (tx: Tx, organizationId: string, from: string, to: string | null, which: SQL | undefined) =>
  tx
    .update(O)
    .set(to ? { toEmail: to } : { status: "echec", nextAttemptAt: null, lastError: NO_ADDRESS })
    .where(
      and(eq(O.organizationId, organizationId), eq(O.status, "en_attente"), sql`lower(${O.toEmail}) = ${from}`, which),
    )
    .returning({ id: O.id });

/** Horaires d'un salarié sans accès à ALTAIR : envoyés à l'adresse de sa fiche. */
export async function followEmployeeAddress(
  tx: Tx,
  before: { id: string; organizationId: string; firstName: string; email: string | null },
  email: string | null,
) {
  const from = clean(before.email),
    to = clean(email);
  if (!from || from === to) return;
  // Une adresse peut servir à deux personnes de l'équipe : le prénom de la première ligne dit pour qui est l'e-mail.
  await moveWaiting(
    tx,
    before.organizationId,
    from,
    to,
    and(eq(O.kind, "planning"), sql`split_part(${O.text}, E'\\n', 1) = ${`Bonjour ${before.firstName},`}`),
  );
}

type SupplierMail = { email: string | null; orderEmail: string | null };
const boxes = (s: SupplierMail) => [...new Set([...orderMailboxes(s), clean(s.email)].filter((x) => x !== null))];

/** Bon de commande, demande d'avoir, avis de paiement et demande de prix d'un fournisseur. */
export async function followSupplierAddress(
  tx: Tx,
  organizationId: string,
  supplierId: string,
  before: SupplierMail,
  after: SupplierMail,
) {
  const S = schema.suppliers,
    P = schema.purchaseOrders;
  const now = boxes(after),
    old = boxes(before);
  const added = now.filter((x) => !old.includes(x));
  for (const [i, from] of old.filter((x) => !now.includes(x)).entries()) {
    const [shared] = await tx
      .select({ id: S.id })
      .from(S)
      .where(
        and(
          eq(S.organizationId, organizationId),
          sql`${S.id} <> ${supplierId} and ${S.deletedAt} is null
            and position(${from} in lower(coalesce(${S.orderEmail}, '') || ' ' || coalesce(${S.email}, ''))) > 0`,
        ),
      )
      .limit(1);
    if (shared) continue;
    const to = added[i] ?? null;
    const moved = await moveWaiting(
      tx,
      organizationId,
      from,
      to,
      inArray(O.kind, ["commande_fournisseur", "demande_avoir", "avis_paiement", "demande_prix"]),
    );
    if (!to || !moved.length) continue;
    // La commande dit à qui son bon est envoyé.
    await tx
      .update(P)
      .set({ emailedTo: sql`left(replace(lower(${P.emailedTo}), ${from}, ${to}), 300)` })
      .where(
        and(
          eq(P.organizationId, organizationId),
          eq(P.supplierId, supplierId),
          sql`${P.emailOutboxIds} && ${sql`array[${sql.join(
            moved.map((m) => sql`${m.id}::uuid`),
            sql`, `,
          )}]`}`,
        ),
      );
  }
}
