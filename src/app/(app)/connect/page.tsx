import Link from "next/link";
import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { requirePage } from "@/lib/auth/session";
import { db, schema } from "@/lib/db/client";
import { CONNECTORS, VERIFICATION_LABEL, type ConnectorDef } from "@/lib/integrations/registry";
import { Badge, Card, PageHeader, buttonClass } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "ALTAIR Connect" };

const STATUS_LABEL = { not_configured: "Non configuré", pending_verification: "Vérification en cours", connected: "Connecté", error: "En erreur", disabled: "Désactivé" } as const;
const STATUS_TONE = { not_configured: "neutral", pending_verification: "warning", connected: "success", error: "danger", disabled: "neutral" } as const;
const VERIF_TONE = { verified: "success", documented_unverified: "warning", unknown: "danger" } as const;

export default async function ConnectPage() {
  const s = await requirePage("connect.view");
  const conns = await db.select().from(schema.integrationConnections).where(eq(schema.integrationConnections.organizationId, s.ctx.organizationId));
  const byProvider = new Map(conns.map((c) => [c.provider, c]));
  const priority = (p: ConnectorDef["priority"]) => ["", "Priorité 1", "Priorité 2", "Priorité 3"][p];
  return (
    <>
      <PageHeader eyebrow="ALTAIR Connect" title="Centre des intégrations"
        description="État réel de chaque connecteur. Aucune connexion n'est simulée : un connecteur non vérifié reste affiché comme tel, avec son mode de secours lorsqu'il existe." />
      <div className="grid gap-4 lg:grid-cols-2">
        {CONNECTORS.map((c) => {
          const conn = byProvider.get(c.provider);
          const status = conn?.status ?? "not_configured";
          return (
            <Card key={c.provider} className="flex flex-col" data-connector={c.provider}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="font-semibold">{c.name}</h2>
                  <p className="text-xs text-muted">{c.category} · {priority(c.priority)} · Phase {c.phase}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
                  <Badge tone={VERIF_TONE[c.verification]}>{VERIFICATION_LABEL[c.verification]}</Badge>
                </div>
              </div>
              <dl className="mt-3 grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5 text-xs">
                <dt className="text-muted">API officielle</dt><dd>{c.officialApi}</dd>
                <dt className="text-muted">Authentification</dt><dd>{c.auth}</dd>
                <dt className="text-muted">Données visées</dt><dd>{c.dataScope}</dd>
                <dt className="text-muted">Vérification</dt><dd>{c.verificationNote}</dd>
                <dt className="text-muted">Dernière synchro</dt><dd>{conn?.lastSyncAt ? conn.lastSyncAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris" }) : "Jamais"}</dd>
                {conn?.lastError && (<><dt className="text-danger">Dernière erreur</dt><dd className="text-danger">{conn.lastError}</dd></>)}
                <dt className="text-muted">Mode de secours</dt><dd>{c.fallback ?? "Aucun pour l'instant"}</dd>
              </dl>
              <div className="mt-auto flex flex-wrap gap-2 pt-4">
                {c.fallbackHref && <Link href={c.fallbackHref} className={buttonClass("primary", "sm")}>Utiliser : {c.fallback}</Link>}
                {c.docsUrl && <a href={c.docsUrl} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "sm")}>Documentation officielle ↗</a>}
                {!c.fallbackHref && <span className="self-center text-[11px] text-muted">Connexion non disponible tant que l&apos;accès n&apos;est pas vérifié.</span>}
              </div>
            </Card>
          );
        })}
      </div>
    </>
  );
}
