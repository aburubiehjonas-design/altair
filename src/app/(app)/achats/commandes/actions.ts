"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { quietAction } from "@/lib/actions/quiet";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { FinancialInputError } from "@/lib/finance";
import { SupplierControlError, PhotoTurnedError } from "@/lib/services/purchasing/supplier-control-commun";
import { acknowledgeSupplierGaps } from "@/lib/services/purchasing/supplier-control-ecarts";
import { removeDeliveryNoteScan, scanDeliveryNote } from "@/lib/services/purchasing/supplier-control";
import { autoCreditFromReception } from "@/lib/services/finance/credit-auto";
import { dlcDuRegistre, lotsSansDate, temperatureIllisible } from "@/lib/purchasing/reception-registre";
import { recordReceptionTemperatures } from "@/lib/services/haccp/reception-haccp";
import { parisInstant } from "@/lib/reservations/rules";
import { RECEPTION_CATEGORIES, type ReceptionCategory } from "@/lib/haccp/rules";
import { saveBudgets } from "@/lib/services/purchasing/purchase-budgets";
import { OrderError } from "@/lib/services/purchasing/orders-commun";
import {
  approveOrder,
  rejectOrder,
  sendOrRequestApproval,
  cancelOrder,
  confirmOrder,
  createOrder,
  orderDraftDifferences,
  rescheduleOrder,
  saveOrderDraft,
  type OrderLinesInput,
} from "@/lib/services/purchasing/orders";
import { assertDeliveryDate, getOrder, reorderOrder } from "@/lib/services/purchasing/orders-lecture";
import { emailOrderToSupplier } from "@/lib/services/purchasing/orders-envoi";
import {
  deleteDraftOrder,
  receiveOrder,
  receptionAlreadySaved,
  type ReceptionInput,
  receptionCountedOn,
  receptionNeverCounted,
} from "@/lib/services/purchasing/orders-reception";
import { champsInchanges } from "@/lib/web/saisie-fusion";
import { COST_CENTERS } from "@/lib/purchasing/cost-centers";
import { asForm } from "@/lib/web/action-args";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { logged } from "@/lib/fallback";

export type OrderState = {
  status: "idle" | "success" | "error";
  message: string | null;
  /** Photo prise de travers : à redresser d'autant de degrés avant de la relire. */
  turn?: 90 | 180 | 270;
};

function toError(e: unknown): OrderState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (
    e instanceof OrderError ||
    e instanceof SupplierControlError ||
    e instanceof FinancialInputError ||
    e instanceof PermissionDeniedError
  )
    return { status: "error", message: e.message };
  console.error("[commandes]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function createOrderAction(_p: OrderState, f: FormData): Promise<OrderState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    let id: string;
    try {
      await assertDeliveryDate(s.ctx, str(f, "supplierId"), str(f, "expectedDate"));
      id = (
        await createOrder(s.ctx, {
          establishmentId: str(f, "establishmentId"),
          supplierId: str(f, "supplierId"),
          expectedDate: str(f, "expectedDate"),
          comment: str(f, "comment"),
        })
      ).id;
    } catch (e) {
      return toError(e);
    }
    // Le bouton retour montre la liste gardée par le navigateur : sans ceci, elle ignore ce qui vient d'être créé (C11-165).
    revalidatePath("/achats", "layout");
    redirect(`/achats/commandes/${id}`);
  });
}

/** Brouillon : payload JSON { expectedDate, comment, lines } ; intent save | send. */
export async function saveOrderAction(_p: OrderState, f: FormData): Promise<OrderState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  const id = str(f, "id");
  let payload: OrderLinesInput;
  try {
    payload = JSON.parse(str(f, "payload")) as OrderLinesInput;
  } catch {
    return { status: "error", message: "Formulaire illisible : rechargez la page." };
  }
  let lines: number;
  let mail = "",
    waiting = false;
  try {
    const other = await changedByOther(
      s.ctx,
      {
        entityType: "purchase_order",
        entityId: id,
        action: "purchase_order.save",
        label: "cette commande",
        detail: () => orderDraftDifferences(s.ctx, id, payload),
      },
      f,
    );
    if (other) return { status: "error", message: other };
    lines = (await saveOrderDraft(s.ctx, id, payload)).lines;
    if (str(f, "intent") === "send") {
      // AC-05 : pas d'envoi pour une date passée ou un jour où le fournisseur ne livre pas.
      const o = await getOrder(s.ctx, id);
      if (o && !o.order.groupId) await assertDeliveryDate(s.ctx, o.order.supplierId, payload.expectedDate);
      // Budget du poste dépassé (v0.401) : la commande attend la validation d'un responsable au lieu de partir.
      const r = await sendOrRequestApproval(s.ctx, id);
      if (!r.sent) waiting = true;
      else if (str(f, "email") === "1") {
        const r = await emailOrderToSupplier(s.ctx, id, s.org.name).catch((e) => {
          console.error("[commandes] e-mail", e);
          return { emailed: false as const, reason: "erreur" };
        });
        mail = r.emailed ? "&mail=ok" : `&mail=${r.reason}`;
      }
    }
  } catch (e) {
    return toError(e);
  }
  if (waiting) {
    revalidatePath("/achats", "layout");
    redirect(`/achats/commandes/${id}?ok=a_valider`);
  }
  if (str(f, "intent") === "send") {
    // L'éditeur de brouillon disparaît : le message est affiché par la page.
    revalidatePath("/achats", "layout");
    redirect(`/achats/commandes/${id}?ok=envoyee${mail}`);
  }
  revalidatePath(`/achats/commandes/${id}`);
  return { status: "success", message: `Brouillon enregistré : ${lines} produit${lines > 1 ? "s" : ""}.` };
}

export async function confirmOrderAction(f: FormData): Promise<void> {
  f = asForm(f);
  return quietAction("confirmOrderAction", async () => {
    const s = await requirePage("purchases.manage");
    await confirmOrder(s.ctx, str(f, "id"));
    revalidatePath("/achats", "layout");
  });
}

/** Le fournisseur livre un autre jour : la date attendue change, rien n'est envoyé au fournisseur. */
export async function rescheduleOrderAction(_p: OrderState, f: FormData): Promise<OrderState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  try {
    await rescheduleOrder(s.ctx, str(f, "id"), str(f, "expectedDate"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/achats", "layout");
  return { status: "success", message: "Jour de livraison changé. Aucun message n'est parti au fournisseur." };
}

export async function cancelOrderAction(_p: OrderState, f: FormData): Promise<OrderState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  try {
    await cancelOrder(s.ctx, str(f, "id"), str(f, "reason"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/achats", "layout");
  return { status: "success", message: "Commande annulée. Si le fournisseur l'avait déjà reçue, prévenez-le." };
}

export async function deleteDraftOrderAction(f: FormData): Promise<void> {
  f = asForm(f);
  return quietAction("deleteDraftOrderAction", async () => {
    const s = await requirePage("purchases.manage");
    await deleteDraftOrder(s.ctx, str(f, "id"));
    revalidatePath("/achats", "layout");
    redirect("/achats/commandes");
  });
}

/** Réception : champs rq:<lineId>, rp:<lineId>, rn:<lineId>. */
/** `&compte=<date>` si un inventaire validé couvre déjà le jour de la livraison : l'écran suivant dit que le stock ne bouge pas. */
async function countedParam(ctx: AccessContext, orderId: string): Promise<string> {
  const on = await receptionCountedOn(ctx, orderId).catch(logged("inventaire du jour de réception", null));
  if (on) return `&compte=${on}`;
  const never = await receptionNeverCounted(ctx, orderId).catch(logged("premier inventaire", false));
  return never ? "&compte=jamais" : "";
}

export async function receiveOrderAction(_p: OrderState, f: FormData): Promise<OrderState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  const ids = [...new Set([...f.keys()].filter((k) => k.startsWith("rq:")).map((k) => k.slice(3)))];
  const input: ReceptionInput = {
    receivedDate: str(f, "receivedDate"),
    receivedTime: str(f, "receivedTime"),
    deliveryNoteNumber: str(f, "deliveryNoteNumber"),
    comment: str(f, "comment"),
    backorder: f.get("backorder") === "1",
    backorderDate: str(f, "backorderDate"),
    lines: ids.map((lineId) => ({
      lineId,
      orderedQuantity: str(f, `ro:${lineId}`) || undefined,
      receivedQuantity: str(f, `rq:${lineId}`),
      receivedUnitPriceHt: str(f, `rp:${lineId}`),
      note: str(f, `rn:${lineId}`),
      expiry: {
        expiresOn: str(f, `rd:${lineId}`),
        kind: (str(f, `rk:${lineId}`) || "dlc") as "dlc" | "ddm",
        lotNumber: str(f, `rl:${lineId}`),
      },
    })),
  };
  const id = str(f, "id");
  const illisible = temperatureIllisible(f, ids);
  if (illisible) return { status: "error", message: illisible };
  try {
    await receiveOrder(s.ctx, id, input);
  } catch (e) {
    // Renvoi d'une réception déjà enregistrée (la réponse s'était perdue) : on ouvre la commande reçue, sans refus.
    const saved =
      e instanceof OrderError && (await receptionAlreadySaved(s.ctx, id, input).catch(logged("réception", false)));
    if (!saved) return toError(e);
    revalidatePath("/", "layout");
    redirect(`/achats/commandes/${id}?ok=recue${await countedParam(s.ctx, id)}`);
  }
  // Écart avec la commande (manquant, prix du BL au-dessus de la mercuriale) : la demande d'avoir est créée toute seule
  // (v0.250) et s'ouvre pour être relue et envoyée d'un clic. Une erreur ici n'annule jamais la réception enregistrée.
  // Températures relevées (v0.250) : registre HACCP des contrôles à réception, rattaché à la commande.
  const temps = ids.flatMap((lineId) => {
    const t = str(f, `rt:${lineId}`).trim(),
      c = str(f, `rc:${lineId}`);
    return t && RECEPTION_CATEGORIES.some((x) => x.code === c)
      ? [
          {
            lineId,
            category: c as ReceptionCategory,
            temperature: t,
            dlc: dlcDuRegistre(f, lineId, input.receivedDate),
            lotNumber: str(f, `rl:${lineId}`) || null,
          },
        ]
      : [];
  });
  const lots = lotsSansDate(f, ids, new Set(temps.map((t) => t.lineId)));
  // Audit ChatGPT OPS-01, OPS-02, OPS-19 (v0.563) : contrôle visuel déclaré, heure réelle de la livraison, et une erreur
  // d'écriture au registre HACCP est montrée à l'écran (la réception, elle, reste enregistrée).
  const visual = str(f, "rpk");
  const receivedAt = /^\d{4}-\d{2}-\d{2}$/.test(input.receivedDate)
    ? parisInstant(input.receivedDate, /^\d{2}:\d{2}$/.test(input.receivedTime ?? "") ? input.receivedTime! : "12:00")
    : new Date();
  let haccpFailed = false;
  await recordReceptionTemperatures(s.ctx, id, temps, receivedAt, undefined, {
    visual: visual === "ok" || visual === "ko" ? visual : null,
    lots,
    notes: Object.fromEntries(ids.map((lineId) => [lineId, str(f, `rn:${lineId}`)])),
  }).catch((e) => {
    console.error("[réception] températures HACCP", e);
    haccpFailed = true;
    return null;
  });
  const credit = await autoCreditFromReception(s.ctx, id).catch((e) => {
    console.error("[réception] avoir automatique", e);
    return null;
  });
  revalidatePath("/", "layout");
  const more = `${haccpFailed ? "&haccp=erreur" : ""}${await countedParam(s.ctx, id)}`;
  redirect(credit ? `/achats/avoirs/${credit.id}?ok=auto${more}` : `/achats/commandes/${id}?ok=recue${more}`);
}

/** Commander à nouveau : nouveau brouillon prérempli depuis une commande précédente. */
export async function reorderAction(_p: OrderState, f: FormData): Promise<OrderState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    let id: string, skipped: number;
    try {
      ({ id, skipped } = await reorderOrder(s.ctx, str(f, "id"), str(f, "expectedDate")));
    } catch (e) {
      return toError(e);
    }
    revalidatePath("/achats", "layout");
    redirect(`/achats/commandes/${id}?ok=recommande${skipped ? `&retires=${skipped}` : ""}`);
  });
}

/** Photo (réduite dans le navigateur) ou PDF du bon de livraison : lecture automatique et comparaison avec la commande. */
export async function scanDeliveryNoteAction(_p: OrderState, f: FormData): Promise<OrderState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  const etat = await uneSeuleFois(f, s.ctx.userId, async (): Promise<OrderState> => {
    const id = str(f, "id");
    const file = f.get("file");
    if (!(file instanceof File) || !file.size)
      return { status: "error", message: "Choisissez ou prenez une photo du bon de livraison." };
    let r: Awaited<ReturnType<typeof scanDeliveryNote>>;
    try {
      r = await scanDeliveryNote(
        s.ctx,
        id,
        await octetsRecus(file),
        undefined,
        undefined,
        str(f, "redressee") === "1",
        str(f, "page") === "suivante",
      );
    } catch (e) {
      if (e instanceof PhotoTurnedError) return { status: "error", message: e.message, turn: e.turn };
      return toError(e);
    }
    if (r.status !== "lu") return { status: "error", message: r.error ?? "Lecture impossible." };
    const m = r.control?.match;
    return {
      status: "success",
      message: !m
        ? "Bon de livraison lu."
        : m.status === "ok"
          ? "Bon de livraison lu : conforme à la commande, au détail près."
          : `Bon de livraison lu : ${m.gapCount} écart${m.gapCount > 1 ? "s" : ""} détecté${m.gapCount > 1 ? "s" : ""} (détail ci-dessous).`,
    };
  });
  // Aussi pour un renvoi déjà traité : après une coupure, la page n'a pas encore montré le résultat.
  revalidatePath(`/achats/commandes/${str(f, "id")}`);
  return etat;
}

/** Retirer le bon de livraison lu (mauvaise photo, mauvais document). */
export async function removeDeliveryNoteScanAction(f: FormData): Promise<void> {
  f = asForm(f);
  return quietAction("removeDeliveryNoteScanAction", async () => {
    const s = await requirePage("purchases.manage");
    const id = str(f, "id");
    await removeDeliveryNoteScan(s.ctx, id, str(f, "scan"));
    revalidatePath(`/achats/commandes/${id}`);
  });
}

export async function acknowledgeSupplierGapsAction(f: FormData): Promise<void> {
  f = asForm(f);
  return quietAction("acknowledgeSupplierGapsAction", async () => {
    const s = await requirePage("purchases.manage");
    await acknowledgeSupplierGaps(s.ctx, str(f, "id"));
    revalidatePath("/", "layout");
  });
}

/** Validation en un clic (v0.401) : la commande part chez le fournisseur, par e-mail si sa fiche a une adresse. */
export async function approveOrderAction(_p: OrderState, f: FormData): Promise<OrderState> {
  f = asForm(f);
  const s = await requirePage("purchases.approve");
  const id = str(f, "id");
  let number: string, missed: string | null;
  try {
    // Demandée il y a quelques jours : sa date a pu passer, ou l'heure limite du fournisseur (C03-307).
    const o = await getOrder(s.ctx, id);
    if (o?.order.approvalRequestedAt) await assertDeliveryDate(s.ctx, o.order.supplierId, o.order.expectedDate);
    number = await approveOrder(s.ctx, id, undefined, str(f, "total") || undefined);
    const mail = await emailOrderToSupplier(s.ctx, id, s.org.name).catch((e) => {
      console.error("[validation] e-mail", e);
      return { emailed: false as const, reason: "erreur" };
    });
    missed = mail.emailed ? null : mail.reason;
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/achats", "layout");
  // Rien n'est parti (C03-329) : la commande s'ouvre, avec la raison et de quoi la transmettre. Sur l'accueil, la carte
  // disparaissait et le responsable croyait le fournisseur prévenu.
  if (missed) redirect(`/achats/commandes/${id}?ok=envoyee&mail=${missed}`);
  return { status: "success", message: `${number} validée et envoyée.` };
}

export async function rejectOrderAction(_p: OrderState, f: FormData): Promise<OrderState> {
  f = asForm(f);
  const s = await requirePage("purchases.approve");
  try {
    await rejectOrder(s.ctx, str(f, "id"), str(f, "reason"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/achats", "layout");
  return { status: "success", message: "Refusée : la commande redevient un brouillon." };
}

/** Budgets de la semaine par poste (v0.401) : champs cuisine, bar, salle, entretien ; vide = pas de budget. */
export async function saveBudgetsAction(_p: OrderState, f: FormData): Promise<OrderState> {
  f = asForm(f);
  const s = await requirePage("purchases.view");
  try {
    // Un budget non touché garde ce qu'un collègue vient d'y mettre (tour 66).
    const inchanges = champsInchanges(f);
    await saveBudgets(
      s.ctx,
      str(f, "establishmentId"),
      Object.fromEntries(COST_CENTERS.filter((c) => !inchanges.has(c)).map((c) => [c, str(f, c)])),
    );
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/achats", "layout");
  return { status: "success", message: "Budgets enregistrés." };
}
