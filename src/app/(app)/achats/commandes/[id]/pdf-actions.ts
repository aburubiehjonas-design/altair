"use server";
import { headers } from "next/headers";
import { requirePage } from "@/lib/auth/session";
import { getOrder } from "@/lib/services/purchasing/orders";
import { browserOrigin, createOrderPdfToken } from "@/lib/purchasing/order-pdf-link";
import { publicOrigin } from "@/lib/http/public-origin";
import { asText } from "@/lib/web/action-args";

/**
 * Lien du bon de commande pour le navigateur du téléphone (applications des stores, v0.441) : jeton de 10 minutes,
 * seulement pour une commande que la personne voit (même périmètre d'établissements).
 */
export async function orderPdfBrowserLink(orderId: string): Promise<{ url: string } | { error: string }> {
  orderId = asText(orderId);
  const s = await requirePage("purchases.view");
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return { error: "Commande introuvable." };
  const data = await getOrder(s.ctx, orderId);
  if (!data || !data.order.number) return { error: "Commande introuvable." };
  const token = createOrderPdfToken({
    org: s.ctx.organizationId,
    user: s.ctx.userId,
    order: orderId,
    est: s.ctx.establishmentIds ? [...s.ctx.establishmentIds] : null,
  });
  return { url: `${browserOrigin(publicOrigin(await headers()))}/api/achats/bon-de-commande/${token}` };
}
