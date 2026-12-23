/**
 * Prêt à encaisser ? Relit le compte Stripe branché sur le serveur et dit au fondateur ce qui empêcherait l'argent
 * d'arriver : mauvais compte, prélèvement pas activé, événements jamais reçus. Lecture seule : rien n'est changé chez Stripe.
 */
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { StripeError, paymentReady, stripeKey, stripeRequest } from "@/lib/billing/stripe-client";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import type { Check, CheckStatus } from "@/lib/services/platform/supervision";
import { EDITOR } from "@/lib/site/legal";
import { siteUrl } from "@/lib/site/url";
import { INVOICE_EVENTS } from "./subscription-sync";
import type { List } from "./stripe-objects";

type Account = {
  id: string;
  charges_enabled?: boolean;
  payouts_enabled?: boolean;
  capabilities?: Record<string, string> | null;
  company?: { name?: string | null } | null;
  business_profile?: { name?: string | null } | null;
  settings?: { dashboard?: { display_name?: string | null } | null } | null;
};
type Endpoint = { url: string; status: string; enabled_events: string[] };

/** Événements dont dépend l'accès des membres. À cocher dans Stripe avec l'adresse `/api/stripe/webhook`. */
export const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "customer.updated",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  ...INVOICE_EVENTS,
  "charge.dispute.created",
  "charge.dispute.updated",
  "charge.dispute.closed",
] as const;

const TIMEOUT = { timeoutMs: 6_000 };
const words = (s: string) => ` ${s.toUpperCase().replace(/[^A-Z0-9]+/g, " ")} `;

function identity(a: Account): Pick<Check, "status" | "detail"> {
  const names = [a.company?.name, a.business_profile?.name, a.settings?.dashboard?.display_name].filter(
    (n): n is string => !!n?.trim(),
  );
  const shown = names[0] ?? a.id;
  // Le compte Stripe d'une autre activité encaisserait l'argent des membres à la place de l'éditeur.
  return names.some((n) => words(n).includes(words(EDITOR.name)))
    ? { status: "ok", detail: `${shown} (${a.id})` }
    : {
        status: "panne",
        detail: `Compte « ${shown} » : ce n'est pas celui de ${EDITOR.name}. N'ouvrez pas l'offre avec ces clés.`,
      };
}

function webhook(endpoints: Endpoint[]): Pick<Check, "status" | "detail"> {
  const url = `${siteUrl()}/api/stripe/webhook`;
  const mine = endpoints.filter((e) => e.url === url && e.status === "enabled");
  if (!mine.length) return { status: "panne", detail: `Ajoutez l'adresse ${url} dans Stripe, rubrique Webhooks.` };
  const missing = WEBHOOK_EVENTS.filter((e) => !mine.some((m) => m.enabled_events.some((x) => x === "*" || x === e)));
  return missing.length
    ? { status: "attention", detail: `Événements à cocher dans Stripe : ${missing.join(", ")}.` }
    : { status: "ok", detail: "Stripe prévient ALTAIR à chaque paiement, refus ou contestation." };
}

/** Contrôles du compte Stripe ; liste vide tant que les clés ne sont pas sur le serveur. */
export async function stripeReadiness(adminUserId: string, dbx: DB = defaultDb): Promise<Check[]> {
  await withoutTenant(() => assertPlatformAdmin(adminUserId, dbx));
  if (!paymentReady()) return [];
  const read = async <T>(path: string, params = {}): Promise<T | StripeError> => {
    try {
      return await stripeRequest<T>("GET", path, params, TIMEOUT);
    } catch (e) {
      if (e instanceof StripeError) return e;
      throw e;
    }
  };
  const [account, endpoints] = await Promise.all([
    read<Account>("/account"),
    read<List<Endpoint>>("/webhook_endpoints", { limit: 100 }),
  ]);
  const check = (code: string, label: string, r: { status: CheckStatus; detail: string }): Check => ({
    code: `stripe-${code}`,
    label,
    ...r,
  });
  const failed = (e: StripeError): Pick<Check, "status" | "detail"> =>
    e.status === 401
      ? { status: "panne", detail: "Clé refusée par Stripe : elle est fausse ou a été révoquée." }
      : { status: "inconnu", detail: "Stripe n'a pas répondu, ou la clé n'a pas le droit de lire ce réglage." };
  const mode = /^(sk|rk)_live_/.test(stripeKey() ?? "");
  const out = [
    check("mode", "Clés", {
      status: mode ? "ok" : "attention",
      detail: mode ? "Clés réelles." : "Clés d'essai : aucun vrai paiement n'est encaissé.",
    }),
  ];
  if (account instanceof StripeError) out.push(check("compte", "Compte Stripe", failed(account)));
  else {
    const able = (code: string) => account.capabilities?.[code] === "active";
    const can = (ok: boolean, yes: string, no: string, bad: CheckStatus) => ({
      status: ok ? ("ok" as const) : bad,
      detail: ok ? yes : no,
    });
    out.push(
      check("compte", "Compte Stripe", identity(account)),
      check(
        "carte",
        "Carte bancaire",
        can(
          !!account.charges_enabled && able("card_payments"),
          "Activée.",
          "Pas activée : terminez la vérification d'identité dans Stripe.",
          "panne",
        ),
      ),
      check(
        "sepa",
        "Prélèvement SEPA",
        can(
          !!account.charges_enabled && able("sepa_debit_payments"),
          "Activé.",
          "Pas activé : seule la carte sera proposée. Activez-le dans Stripe, Moyens de paiement.",
          "attention",
        ),
      ),
      check(
        "virements",
        "Virements vers votre banque",
        can(
          !!account.payouts_enabled,
          "Activés.",
          "Bloqués : l'argent encaissé reste chez Stripe. Vérifiez votre IBAN dans Stripe.",
          "panne",
        ),
      ),
    );
  }
  out.push(
    check(
      "evenements",
      "Messages reçus de Stripe",
      endpoints instanceof StripeError ? failed(endpoints) : webhook(endpoints.data),
    ),
  );
  return out;
}
