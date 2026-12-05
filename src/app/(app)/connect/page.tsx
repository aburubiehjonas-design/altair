import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { APP_SECTIONS, APP_STATE_LABEL, APP_STATE_TONE, initials, isAppSection, type AppSection } from "@/lib/integrations/apps";
import { BRAND_LOGOS } from "@/lib/integrations/logos";
import { integrationHub, type AppCard } from "@/lib/services/integrations-hub";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, PageHeader, buttonClass } from "@/components/ui/primitives";
import { disconnectAppAction, testIntegrationAction } from "./actions";

export const metadata: Metadata = { title: "Intégrations" };

const when = (x: Date) => x.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const smallBtn = "h-9 rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold shadow-xs hover:bg-surface-2 hover:border-border-strong disabled:cursor-not-allowed disabled:opacity-50";
const dangerBtn = "h-9 rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold text-danger shadow-xs hover:border-danger disabled:cursor-not-allowed disabled:opacity-50";

function Logo({ name, logo }: { name: string; logo: string | null }) {
  const b = logo ? BRAND_LOGOS[logo] : undefined;
  if (b) return (
    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-white" aria-hidden="true">
      <svg viewBox="0 0 24 24" className="size-6" fill={b.hex}><path d={b.path} /></svg>
    </span>
  );
  return <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-surface-2 text-[13px] font-bold tracking-tight text-fg" aria-hidden="true">{initials(name)}</span>;
}

function AppCardView({ c }: { c: AppCard }) {
  const { app } = c;
  const showEsts = app.perEstablishment && c.establishments.length > 1;
  const one = app.perEstablishment && c.establishments.length === 1 ? c.establishments[0]! : null;
  const estHidden = (id: string | null) => ({ provider: app.provider, establishmentId: id ?? "" });
  const liveHere = (s: string) => s === "connected" || s === "error" || s === "checking";
  return (
    <Card className="flex min-w-0 flex-col gap-3 p-4" data-app={app.key} data-state={c.state}>
      <div className="flex items-start gap-3">
        <Logo name={app.name} logo={app.logo} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <h3 className="text-[15px] font-semibold leading-tight text-fg">{app.name}</h3>
            <Badge tone={APP_STATE_TONE[c.state]}>{APP_STATE_LABEL[c.state]}</Badge>
          </div>
          <p className="mt-0.5 line-clamp-2 text-xs text-muted">{app.purpose}</p>
        </div>
      </div>

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted">Compte</dt><dd className="truncate" data-account>{c.account ?? "—"}</dd>
        <dt className="text-muted">Dernière synchro</dt><dd>{c.lastSyncAt ? when(c.lastSyncAt) : "Jamais"}</dd>
      </dl>
      {c.error && <p className="line-clamp-3 text-xs text-danger" role="status">{c.error}</p>}

      {showEsts && (
        <ul className="space-y-1.5 border-t border-border pt-2 text-xs">
          {c.establishments.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 truncate">{e.name}{e.account ? <span className="text-muted"> · {e.account}</span> : null}</span>
              <span className="flex items-center gap-1.5">
                <Badge tone={APP_STATE_TONE[e.state]}>{APP_STATE_LABEL[e.state]}</Badge>
                {c.canConnect && !liveHere(e.state) && app.connectHref && <Link href={`${app.connectHref}?e=${e.id}`} className="font-semibold text-accent hover:underline">Connecter</Link>}
              </span>
              {c.canTest && liveHere(e.state) && (
                <ActionForm action={testIntegrationAction} hidden={estHidden(e.id)} submit={`Tester ${e.name}`} pending="Test…" className="w-full space-y-1" buttonClass={smallBtn} />
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-auto flex flex-wrap items-start gap-2 pt-1">
        {c.canConnect && app.connectHref && (!one || !liveHere(one.state) || c.state === "error") && !showEsts && (
          <Link href={one ? `${app.connectHref}?e=${one.id}` : app.connectHref} className={buttonClass("primary", "sm")} data-connect>{c.state === "error" ? "Reconnecter" : "Connecter"}</Link>
        )}
        {c.canConfigure && app.configureHref && (c.state === "connected" || c.state === "active" || c.state === "checking" || c.state === "error" || !c.fallback) && (
          <Link href={app.configureHref} className={buttonClass("secondary", "sm")}>Configurer</Link>
        )}
        {c.fallback && c.state !== "connected" && (
          <Link href={c.fallback.href} className={buttonClass("secondary", "sm") + " h-auto! min-h-8 max-w-full whitespace-normal py-1.5 text-left leading-snug"} title={c.fallback.label}>En attendant : {c.fallback.label.split(/[,(]/)[0]!.trim()}</Link>
        )}
        {c.canTest && !app.perEstablishment && (
          <ActionForm action={testIntegrationAction} hidden={estHidden(null)} submit="Tester" pending="Test…" className="space-y-2" buttonClass={smallBtn} />
        )}
        {c.canTest && one && liveHere(one.state) && (
          <ActionForm action={testIntegrationAction} hidden={estHidden(one.id)} submit="Tester" pending="Test…" className="space-y-2" buttonClass={smallBtn} />
        )}
        {c.canDisconnect && (
          <ActionForm action={disconnectAppAction} hidden={estHidden(null)} submit="Déconnecter" pending="Déconnexion…" className="space-y-2" buttonClass={dangerBtn}
            confirm={`Déconnecter ${app.name} ? L'accès enregistré sera effacé d'ALTAIR. Rien n'est supprimé chez l'éditeur.`} />
        )}
        {app.perEstablishment && c.canTest && one && liveHere(one.state) && (
          <ActionForm action={disconnectAppAction} hidden={estHidden(one.id)} submit="Déconnecter" pending="Déconnexion…" className="space-y-2" buttonClass={dangerBtn}
            confirm={`Déconnecter ${app.name} pour ${one.name} ? L'accès${app.provider === "pennylane" ? ", les données lues et l'historique des synchronisations" : ""} seront effacés d'ALTAIR. Rien n'est supprimé chez l'éditeur.`} />
        )}
      </div>
      {c.advancedHref && <Link href={c.advancedHref} className="self-end text-[11px] font-medium text-muted hover:text-fg hover:underline">Paramètres avancés</Link>}
    </Card>
  );
}

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("connect.view");
  const raw = (await searchParams).categorie;
  const section: AppSection | null = typeof raw === "string" && isAppSection(raw) ? raw : null;
  const hub = await integrationHub(s.ctx);
  const sections = APP_SECTIONS.filter((x) => !section || x.code === section);
  const toFix = hub.cards.filter((c) => c.state === "error");
  return (
    <>
      <PageHeader eyebrow="Administration" title="Intégrations"
        description={hub.demo ? "Démonstration : les applications sont affichées connectées avec des données fictives. Rien n'est lu ni envoyé chez les éditeurs."
          : "Connectez vos applications une seule fois : ALTAIR lit ensuite les données tout seul. Une application n'est affichée « Connectée » qu'après un échange réel réussi."} />

      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" data-integrations-summary>
        <span><strong className="num tabular-nums">{hub.summary.connected}</strong> <span className="text-muted">connectée{hub.summary.connected > 1 ? "s" : ""} sur {hub.summary.total}</span></span>
        {hub.summary.toFix > 0 && <span className="text-danger"><strong className="num tabular-nums">{hub.summary.toFix}</strong> à reconnecter</span>}
      </div>
      {toFix.length > 0 && (
        <div className="mb-4"><Alert tone="danger" title={`À reconnecter : ${toFix.map((c) => c.app.name).join(", ")}`}>Les données de ces applications ne sont plus à jour. Utilisez « Reconnecter » ou « Tester » sur leur carte.</Alert></div>
      )}

      <nav aria-label="Filtrer par rubrique" className="mb-5 flex flex-wrap gap-2" data-integrations-filter>
        <Link href="/connect" aria-current={section ? undefined : "page"} className={buttonClass(section ? "secondary" : "primary", "sm")}>Toutes</Link>
        {APP_SECTIONS.map((x) => (
          <Link key={x.code} href={`/connect?categorie=${x.code}`} aria-current={section === x.code ? "page" : undefined} className={buttonClass(section === x.code ? "primary" : "secondary", "sm")}>{x.label}</Link>
        ))}
      </nav>

      <div className="space-y-8">
        {sections.map((x) => {
          const cards = hub.cards.filter((c) => c.app.section === x.code);
          return (
            <section key={x.code} aria-labelledby={`rubrique-${x.code}`} data-section={x.code}>
              <h2 id={`rubrique-${x.code}`} className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">{x.label}</h2>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {cards.map((c) => <AppCardView key={c.app.key} c={c} />)}
              </div>
            </section>
          );
        })}
      </div>

      <p className="mt-8 text-xs text-muted">
        Clés et jetons sont chiffrés sur le serveur et ne sont jamais renvoyés à l&apos;écran. Chaque restaurant connecte ses propres comptes.
        Une application déconnectée vous est signalée (cloche, e-mail, téléphone selon vos préférences de notification).{" "}
        <Link href="/connect/comptes" className="font-medium text-fg underline">Mise en route d&apos;un nouveau restaurant</Link>
      </p>
    </>
  );
}
