/**
 * Cartes de fidélité supprimées dans ALTAIR alors que le client les avait rangées dans Google Wallet (tour 32, C21-127) : la copie
 * de Google gardait son prénom et une carte « active ». Elle est désactivée et vidée. Appelé après la transaction qui supprime
 * les cartes, par des services qui ont déjà vérifié les droits ; ne lève jamais d'erreur : le résultat est rendu et tracé.
 */
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { writeAudit } from "@/lib/services/core/audit";
import { googleWalletConfig, type GoogleWalletConfig } from "@/lib/wallet/config";
import { closeObject } from "@/lib/wallet/google";

/** Essais par carte : un refus passager de Google ne doit pas laisser un prénom chez lui. */
const TRIES = 3;
/** Cartes traitées en même temps (fermeture d'un compte : des centaines de cartes). */
const PARALLEL = 5;

export interface WalletClosing {
  closed: number;
  failed: number;
}

export async function closeGoogleCards(
  who: { organizationId: string; userId: string | null },
  cardIds: readonly string[],
  dbx: DB = defaultDb,
  o: { cfg?: GoogleWalletConfig | null; fetchFn?: typeof fetch; waitMs?: number } = {},
): Promise<WalletClosing> {
  if (!cardIds.length) return { closed: 0, failed: 0 };
  const cfg = o.cfg === undefined ? googleWalletConfig() : o.cfg;
  const failed: string[] = [];
  const one = async (id: string) => {
    if (!cfg) return void failed.push(id);
    for (let i = 1; i <= TRIES; i++)
      try {
        return await closeObject(id, cfg, o.fetchFn);
      } catch (e) {
        if (i === TRIES) {
          console.error("[google wallet] carte non désactivée", e);
          failed.push(id);
        } else await new Promise((r) => setTimeout(r, (o.waitMs ?? 500) * i));
      }
  };
  for (let i = 0; i < cardIds.length; i += PARALLEL) await Promise.all(cardIds.slice(i, i + PARALLEL).map(one));
  const closed = cardIds.length - failed.length;
  try {
    await writeAudit(dbx, {
      organizationId: who.organizationId,
      userId: who.userId,
      action: "loyalty.wallet_close",
      entityType: "loyalty_card",
      entityId: null,
      // Numéros internes sans donnée personnelle : ils servent à finir à la main ce que Google a refusé.
      after: { closed, failed },
    });
  } catch (e) {
    console.error("[google wallet] journal", e);
  }
  return { closed, failed: failed.length };
}
