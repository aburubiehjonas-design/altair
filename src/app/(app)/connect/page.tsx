import { Fragment } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import {
  AVAILABILITY_LABEL,
  CONNECTORS,
  CONNECTOR_FAMILIES,
  VERIFICATION_LABEL,
  isConnectorFamily,
  type Availability,
  type ConnectorDef,
} from "@/lib/integrations/registry";
import { HEALTH_LABEL, HEALTH_TONE } from "@/lib/integrations/health";
import { connectOverview } from "@/lib/services/account/connect";
import { Badge, Card, PageHeader, buttonClass } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "ALTAIR Connect" };

const when = (x: Date) =>
  x.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const AVAIL_TONE: Record<Availability, "success" | "warning" | "danger" | "neutral"> = {
  verified: "success",
  to_verify: "warning",
  access_required: "neutral",
  unavailable: "danger",
};

export default async function ConnectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("connect.view");
  const raw = (await searchParams).categorie;
  const family = isConnectorFamily(typeof raw === "string" ? raw : null) ? (raw as ConnectorDef["family"]) : null;
  const o = await connectOverview(s.ctx);
  const shown = family ? o.items.filter((i) => i.def.family === family) : o.items;
  const count = (f: string) => CONNECTORS.filter((c) => c.family === f).length;
  const priority = (p: ConnectorDef["priority"]) => ["", "Priorité 1", "Priorité 2", "Priorité 3"][p];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Connect"
        title="Centre des intégrations"
        description={
          "État réel de chaque connecteur. Aucune connexion n'est simulée : un connecteur non vérifié reste affiché comme tel, avec son mode de secours lorsqu'il existe."
        }
      />
      <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4" data-connect-summary>
        {[
          { label: "Services au catalogue", value: o.summary.catalogue },
          { label: "Services connectés", value: o.summary.connected },
          { label: "En bonne santé", value: o.summary.healthy },
          { label: "À surveiller", value: o.summary.attention },
        ].map((k) => (
          <Card key={k.label} className="p-4">
            <p className="text-xs font-medium text-muted">{k.label}</p>
            <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em] tabular-nums">{k.value}</p>
          </Card>
        ))}
      </div>
      <nav aria-label="Filtrer par catégorie" className="mb-4 flex flex-wrap gap-2" data-connect-filter>
        <Link
          href="/connect"
          aria-current={family ? undefined : "page"}
          className={buttonClass(family ? "secondary" : "primary", "sm")}
        >
          Toutes ({CONNECTORS.length})
        </Link>
        {CONNECTOR_FAMILIES.map((f) => (
          <Link
            key={f.code}
            href={`/connect?categorie=${f.code}`}
            aria-current={family === f.code ? "page" : undefined}
            data-family={f.code}
            className={buttonClass(family === f.code ? "primary" : "secondary", "sm")}
          >
            {f.label} ({count(f.code)})
          </Link>
        ))}
      </nav>
      <p className="mb-4 text-xs text-muted">
        <strong>Vérifié</strong> : un appel réel a réussi. <strong>À vérifier</strong> : documenté, jamais testé avec
        vos accès. <strong>Accès requis</strong> : l&apos;accès doit être demandé à l&apos;éditeur.{" "}
        <strong>Non disponible</strong> : aucune API confirmée ; utilisez le mode de secours.
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        {shown.map((item) => {
          const c = item.def;
          const avail = item.availability;
          const live = item.connections.some((x) => x.hasSecret);
          return (
            <Card
              key={c.provider}
              className="flex flex-col"
              data-connector={c.provider}
              data-availability={avail}
              data-health={item.health}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-lead font-semibold text-fg">
                    <Link href={`/connect/${c.provider}`} className="inline-flex min-h-6 items-center hover:underline">
                      {c.name}
                    </Link>
                  </h2>
                  <p className="text-xs text-muted">
                    {c.category} · {priority(c.priority)} · Phase {c.phase}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone={AVAIL_TONE[avail]}>{AVAILABILITY_LABEL[avail]}</Badge>
                  {item.connections.length > 0 && (
                    <Badge tone={HEALTH_TONE[item.health]}>{HEALTH_LABEL[item.health]}</Badge>
                  )}
                </div>
              </div>
              <dl className="mt-4 grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-2 text-meta leading-snug [overflow-wrap:anywhere]">
                <dt className="text-muted">API officielle</dt>
                <dd className="line-clamp-3">{c.officialApi}</dd>
                <dt className="text-muted">Authentification</dt>
                <dd>{c.auth}</dd>
                <dt className="text-muted">Données visées</dt>
                <dd>{c.dataScope}</dd>
                <dt className="text-muted">Vérification</dt>
                <dd className="line-clamp-4">
                  {VERIFICATION_LABEL[c.verification]}. {c.verificationNote}
                </dd>
                <dt className="text-muted">Source</dt>
                <dd className="line-clamp-2">
                  {c.source}{" "}
                  <span className="text-muted">(fiche vérifiée le {c.checkedOn.split("-").reverse().join("/")})</span>
                </dd>
                <dt className="text-muted">Dernière lecture</dt>
                <dd>{item.lastSyncAt ? when(item.lastSyncAt) : "Jamais"}</dd>
                {item.syncable && live && (
                  <>
                    <dt className="text-muted">Prochaine lecture</dt>
                    <dd>{item.nextSyncAt ? when(item.nextSyncAt) : "Manuelle seulement"}</dd>
                  </>
                )}
                {item.errors.map((e, i) => (
                  <Fragment key={i}>
                    <dt className="text-danger">Erreur{e.establishmentName ? ` (${e.establishmentName})` : ""}</dt>
                    <dd className="text-danger">{e.message}</dd>
                  </Fragment>
                ))}
                <dt className="text-muted">Mode de secours</dt>
                <dd className="line-clamp-3">{c.fallback ?? "Aucun pour l'instant"}</dd>
              </dl>
              <div className="mt-auto flex flex-wrap gap-2 pt-4">
                <Link
                  href={`/connect/${c.provider}`}
                  className={buttonClass(item.actionable ? "primary" : "secondary", "sm")}
                  data-connector-link
                >
                  {item.actionable ? (live ? "Gérer la connexion" : "Connecter") : "Voir la fiche"}
                </Link>
                {c.fallbackHref && !item.actionable && (
                  <Link
                    href={c.fallbackHref}
                    className={
                      buttonClass("secondary", "sm") +
                      " h-auto! min-h-8 max-w-full justify-start whitespace-normal py-1.5 text-left leading-snug"
                    }
                  >
                    Utiliser : {c.fallback}
                  </Link>
                )}
                {c.docsUrl && (
                  <a
                    href={c.docsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonClass("secondary", "sm")}
                  >
                    Documentation officielle ↗
                  </a>
                )}
                {!c.fallbackHref && !item.actionable && (
                  <span className="self-center text-xs text-muted">
                    Connexion non disponible tant que l&apos;accès n&apos;est pas vérifié.
                  </span>
                )}
              </div>
            </Card>
          );
        })}
      </div>
    </>
  );
}
