/** Réglages de l'éditeur pour les prélèvements : identifiant créancier, IBAN qui reçoit l'argent, version du fichier. */
import { eq, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import { checkIban, normalizeCreditorId } from "@/lib/billing/sepa";
import { writeAudit } from "@/lib/services/core/audit";
import { PlatformActionError, assertPlatformAdmin } from "@/lib/services/platform/platform";
import type { Tx } from "./accounts";

const R = schema.billingSettings;

export type Creditor = { creditorId: string; iban: string; ibanLast4: string; fileVersion: "08" | "02" };

/** Null : abonnements fermés. L'IBAN sort en clair : pour le fichier de la banque et pour les virements des membres. */
export async function creditor(dbx: DB | Tx = defaultDb): Promise<Creditor | null> {
  return withoutTenant(async () => {
    const [r] = await dbx.select().from(R).where(eq(R.id, 1));
    return r
      ? { creditorId: r.creditorId, iban: open(r.ibanEnc), ibanLast4: r.ibanLast4, fileVersion: r.fileVersion }
      : null;
  });
}

export async function pennylaneToken(dbx: DB | Tx = defaultDb): Promise<string | null> {
  const [r] = await dbx.select({ enc: R.pennylaneTokenEnc }).from(R).where(eq(R.id, 1));
  return r?.enc ? open(r.enc) : null;
}

/** Réglages pour l'écran du fondateur : aucun secret, les quatre derniers caractères de l'IBAN seulement. */
export async function settingsView(adminUserId: string, dbx: DB = defaultDb) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const [r] = await dbx.select().from(R).where(eq(R.id, 1));
    return r
      ? {
          creditorId: r.creditorId,
          ibanLast4: r.ibanLast4,
          fileVersion: r.fileVersion,
          pennylane: !!r.pennylaneTokenEnc,
        }
      : null;
  });
}

export type SettingsInput = { creditorId: string; iban: string; fileVersion: string; pennylaneToken: string };

/** Enregistre les réglages ; la première fois, les abonnements s'ouvrent. IBAN ou clé laissés vides : inchangés. */
export async function saveSettings(
  adminUserId: string,
  input: SettingsInput,
  meta: { ip: string | null },
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<{ opened: boolean }> {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    if (!encryptionAvailable()) throw new PlatformActionError("Le chiffrement du serveur n'est pas réglé.");
    const creditorId = normalizeCreditorId(input.creditorId);
    if (!creditorId)
      throw new PlatformActionError(
        "Cet identifiant créancier n'est pas bon. Il commence par FR et a 13 caractères : recopiez-le depuis le courrier de votre banque.",
      );
    const fileVersion = input.fileVersion === "02" ? "02" : "08";
    const token = input.pennylaneToken.trim();
    if (token && !/^[\w.~+/=-]{20,2000}$/.test(token))
      throw new PlatformActionError("Cette clé Pennylane n'a pas la bonne forme : copiez-la en entier.");
    return dbx.transaction(async (tx) => {
      const [before] = await tx.select().from(R).where(eq(R.id, 1)).for("update");
      if (before && before.creditorId !== creditorId) {
        const [signed] = await tx
          .select({ id: schema.billingMandates.id })
          .from(schema.billingMandates)
          .where(isNull(schema.billingMandates.endedAt))
          .limit(1);
        if (signed)
          throw new PlatformActionError(
            "Des membres ont signé leur autorisation avec l'identifiant actuel : le changer ferait refuser leurs prélèvements. Demandez à Claude de préparer ce changement.",
          );
      }
      let account: { ibanEnc: string; ibanLast4: string };
      if (input.iban.trim() || !before) {
        const c = checkIban(input.iban);
        if ("error" in c) throw new PlatformActionError(c.error.replace("du restaurant", "qui reçoit l'argent"));
        account = { ibanEnc: seal(c.iban), ibanLast4: c.iban.slice(-4) };
      } else account = { ibanEnc: before.ibanEnc, ibanLast4: before.ibanLast4 };
      const row = {
        creditorId,
        ...account,
        fileVersion: fileVersion as "08" | "02",
        pennylaneTokenEnc: token ? seal(token) : (before?.pennylaneTokenEnc ?? null),
        updatedAt: now,
      };
      await tx
        .insert(R)
        .values({ id: 1, ...row })
        .onConflictDoUpdate({ target: R.id, set: row });
      await writeAudit(tx, {
        organizationId: null,
        userId: adminUserId,
        action: "platform.billing_settings",
        entityType: "platform_settings",
        entityId: "1",
        before: before
          ? { creditorId: before.creditorId, iban: before.ibanLast4, fileVersion: before.fileVersion }
          : null,
        after: { creditorId, iban: account.ibanLast4, fileVersion, pennylane: !!row.pennylaneTokenEnc },
        ip: meta.ip,
      });
      return { opened: !before };
    });
  });
}
