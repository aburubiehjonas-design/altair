import Link from "next/link";
import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { requirePage } from "@/lib/auth/session";
import { db, schema } from "@/lib/db/client";
import { AVAILABILITY_LABEL, CONNECTORS, CONNECTOR_FAMILIES, VERIFICATION_LABEL, connectorAvailability, isConnectorFamily, type Availability, type ConnectorDef } from "@/lib/integrations/registry";
import { Badge, Card, PageHeader, buttonClass } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "ALTAIR Connect" };

const STATUS_LABEL = { not_configured: "Non configuré", pending_verification: "Vérification en cours", connected: "Connexion testée", error: "En erreur", disabled: "Désactivé" } as const;
const STATUS_TONE = { not_configured: "neutral", pending_verification: "warning", connected: "success", error: "danger", disabled: "neutral" } as const;
const AVAIL_TONE: Record<Availability, "success" | "warning" | "danger" | "neutral"> = { verified: "success", to_verify: "warning", access_required: "neutral", unavailable: "danger" };

export default async function ConnectPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("connect.view");
  const raw = (await searchParams).categorie;
  const family = isConnectorFamily(typeof raw === "string" ? raw : null) ? (raw as ConnectorDef["family"]) : null;
  const shown = family ? CONNECTORS.filter((c) => c.family === family) : CONNECTORS;
  const count = (f: string) => CONNECTORS.filter((c) => c.family === f).length;
  const conns = await db.select().from(schema.integrationConnections).where(eq(schema.integrationConnections.organizationId, s.ctx.organizationId));
  const byProvider = new Map(conns.map((c) => [c.provider, c]));
  const priority = (p: ConnectorDef["priority"]) => ["", "Priorité 1", "Priorité 2", "Priorité 3"][p];
  return (
    <>
      <PageHeader eyebrow="ALTAIR Connect" title="Centre des intégrations"
        description="État réel de chaque connecteur. Aucune connexion n'est simulée : un connecteur non vérifié reste affiché comme tel, avec son mode de secours lorsqu'il existe." />
      <nav aria-label="Filtrer par catégorie" className="mb-4 flex flex-wrap gap-2" data-connect-filter>
        <Link href="/connect" aria-current={family ? undefined : "page"} className={buttonClass(family ? "secondary" : "primary", "sm")}>Toutes ({CONNECTORS.length})</Link>
        {CONNECTOR_FAMILIES.map((f) => (
          <Link key={f.code} href={`/connect?categorie=${f.code}`} aria-current={family === f.code ? "page" : undefined} data-family={f.code}
            className={buttonClass(family === f.code ? "primary" : "secondary", "sm")}>{f.label} ({count(f.code)})</Link>
        ))}
      </nav>
      <p className="mb-4 text-xs text-muted">
        <strong>Vérifié</strong> : un appel réel a réussi. <strong>À vérifier</strong> : documenté, jamais testé avec vos accès. <strong>Accès requis</strong> : l&apos;accès doit être demandé à l&apos;éditeur. <strong>Non disponible</strong> : aucune API confirmée ; utilisez le mode de secours.
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        {shown.map((c) => {
          const conn = byProvider.get(c.provider);
          const status = conn?.status ?? "not_configured";
          const avail = connectorAvailability(c);
          return (
            <Card key={c.provider} className="flex flex-col" data-connector={c.provider} data-availability={avail}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="font-semibold">{c.name}</h2>
                  <p className="text-xs text-muted">{c.category} · {priority(c.priority)} · Phase {c.phase}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone={AVAIL_TONE[avail]}>{AVAILABILITY_LABEL[avail]}</Badge>
                  {conn && <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>}
                </div>
              </div>
              <dl className="mt-3 grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5 text-xs">
                <dt className="text-muted">API officielle</dt><dd>{c.officialApi}</dd>
                <dt className="text-muted">Authentification</dt><dd>{c.auth}</dd>
                <dt className="text-muted">Données visées</dt><dd>{c.dataScope}</dd>
                <dt className="text-muted">Vérification</dt><dd>{VERIFICATION_LABEL[c.verification]}. {c.verificationNote}</dd>
                <dt className="text-muted">Source</dt><dd>{c.source} <span className="text-muted">(fiche vérifiée le {c.checkedOn.split("-").reverse().join("/")})</span></dd>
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
