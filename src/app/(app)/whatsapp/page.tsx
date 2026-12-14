import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { publicOrigin } from "@/lib/http/public-origin";
import { getOnlineSettings } from "@/lib/services/online-booking";
import { getEvent } from "@/lib/services/marketing-calendar";
import { getWhatsapp, usableTemplates, WhatsappError } from "@/lib/services/whatsapp";
import type { WaTemplate } from "@/lib/whatsapp/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { EstablishmentPicker } from "../haccp/ui";
import { capAction, connectAction, contactAction, disconnectAction } from "./actions";
import { AutoSend } from "./auto-send";
import { Composer } from "./composer";

export const metadata: Metadata = { title: "WhatsApp" };
const H2 = ({ children }: { children: React.ReactNode }) => <h2 className="mb-2 text-[17px] font-bold tracking-[-0.02em] text-fg">{children}</h2>;
const stamp = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const ghost = "inline-flex h-11 items-center justify-center rounded-[10px] border border-border bg-surface px-3 text-xs font-semibold shadow-xs hover:bg-surface-2 disabled:opacity-50 lg:h-9";
/** Légende du calendrier sans les mots-dièse (inutiles sur WhatsApp). */
const fromCaption = (c: string) => c.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();

export default async function WhatsappPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const manage = hasPermission(s.ctx, "marketing.manage");
  const origin = publicOrigin(await headers());
  const wa = await getWhatsapp(s.ctx, est.id);
  const online = hasPermission(s.ctx, "reservations.view") ? await getOnlineSettings(s.ctx, est.id) : null;
  const bookingUrl = online?.enabled && online.token ? `${origin}/reserver/${online.token}` : null;
  const eventId = typeof sp.evenement === "string" ? sp.evenement : null;
  const ev = eventId ? await getEvent(s.ctx, eventId).catch(() => null) : null;
  const initial = ev ? (ev.caption ? fromCaption(ev.caption) : [ev.title, ev.detail, ev.offer].filter(Boolean).join("\n")) : "";
  let templates: WaTemplate[] = [], templateError: string | null = null;
  if (wa.connected) {
    try { templates = await usableTemplates(s.ctx, est.id); }
    catch (e) { templateError = e instanceof WhatsappError ? e.message : "Meta ne répond pas pour le moment."; }
  }
  return (
    <>
      <PageHeader eyebrow="ALTAIR Marketing" title="WhatsApp" description="Annoncez vos soirées et vos menus à vos clients, et laissez-les vous écrire."
        actions={<EstablishmentPicker action="/whatsapp" establishments={scope.establishments} selected={est.id} />} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <H2>Annonce sans frais</H2>
          <Card data-wa-free>
            {ev && <p className="mb-3 text-xs text-muted">Préparée depuis l&apos;événement « {ev.title} » du calendrier.</p>}
            <Composer initial={initial} bookingUrl={bookingUrl} />
            <p className="mt-3 text-xs text-muted">WhatsApp s&apos;ouvre avec le message prêt : envoyez-le à votre chaîne, à une liste de diffusion ou à vos contacts depuis l&apos;application WhatsApp Business (gratuite). Une liste de diffusion n&apos;atteint que les clients qui ont enregistré votre numéro.</p>
            {!ev && <p className="mt-2 text-xs"><Link href="/calendrier-marketing" className="text-accent underline">Partir d&apos;un événement du calendrier</Link></p>}
          </Card>

          <H2>Bouton « Écrire sur WhatsApp »</H2>
          <Card data-wa-contact>
            <p className="mb-3 text-sm text-muted">Sur votre page de réservation : le client vous écrit sur WhatsApp en un geste. Gratuit.</p>
            {manage ? (
              <ActionForm action={contactAction} hidden={{ establishmentId: est.id }} submit="Enregistrer">
                <div className="max-w-72"><Label htmlFor="wa-phone">Numéro WhatsApp du restaurant</Label>
                  <Input id="wa-phone" name="phone" type="tel" defaultValue={wa.contactPhone ? `+${wa.contactPhone}` : ""} placeholder="06 12 34 56 78" /></div>
              </ActionForm>
            ) : <p className="text-sm">{wa.contactPhone ? `+${wa.contactPhone}` : "Aucun numéro."}</p>}
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <H2>Envoi automatique</H2>
          <Card data-wa-auto-card>
            <p className="mb-3 text-sm"><b className="num">{wa.audience}</b> client(s) d&apos;accord pour WhatsApp · <b className="num">{wa.used}</b> / {wa.cap} messages ce mois-ci</p>
            <div className="mb-3"><Alert tone="warning" title="Payant chez Meta">ALTAIR reste gratuit, mais Meta facture chaque message promotionnel envoyé automatiquement, sur le compte WhatsApp Business du restaurant. Le plafond bloque les envois au-delà.</Alert></div>
            {!wa.connected ? (
              manage ? (<>
                <p className="mb-3 text-sm text-muted">Reliez le compte WhatsApp Business Platform de votre restaurant (WhatsApp Manager › API) : identifiant du compte, identifiant du numéro et jeton d&apos;accès permanent.</p>
                {!wa.encryption && <div className="mb-3"><Alert tone="danger" title="Connexion impossible pour l'instant">Le chiffrement des secrets n&apos;est pas configuré sur le serveur.</Alert></div>}
                <ActionForm action={connectAction} hidden={{ establishmentId: est.id }} submit="Relier" pending="Vérification chez Meta…" reset>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div><Label htmlFor="wa-waba" required>Identifiant du compte</Label><Input id="wa-waba" name="wabaId" inputMode="numeric" required autoComplete="off" /></div>
                    <div><Label htmlFor="wa-pnid" required>Identifiant du numéro</Label><Input id="wa-pnid" name="phoneNumberId" inputMode="numeric" required autoComplete="off" /></div>
                  </div>
                  <div><Label htmlFor="wa-token" required>Jeton d&apos;accès</Label><Input id="wa-token" name="token" type="password" required autoComplete="off" /></div>
                </ActionForm>
              </>) : <p className="text-sm text-muted">Compte WhatsApp Business non relié.</p>
            ) : (<>
              <p className="mb-3 text-sm"><Badge tone="success">Relié</Badge> Compte {wa.wabaId} · numéro {wa.phoneNumberId}</p>
              {templateError ? <Alert tone="warning" title="Modèles illisibles">{templateError}</Alert>
                : manage ? <AutoSend establishmentId={est.id} templates={templates} audience={wa.audience} left={wa.left} /> : null}
              {manage && <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-border pt-4">
                <ActionForm action={capAction} hidden={{ establishmentId: est.id }} submit="Enregistrer" className="flex items-end gap-2 space-y-0" buttonClass={ghost}>
                  <div className="w-36"><Label htmlFor="wa-cap">Plafond par mois</Label><Input id="wa-cap" name="cap" type="number" min={1} max={10000} defaultValue={wa.cap} /></div>
                </ActionForm>
                <ActionForm action={disconnectAction} hidden={{ establishmentId: est.id }} submit="Déconnecter" buttonClass={ghost} confirm="Déconnecter le compte WhatsApp ? Les messages pas encore partis sont annulés." />
              </div>}
            </>)}
          </Card>

          {wa.batches.length > 0 && (<>
            <H2>Derniers envois</H2>
            <Card className="!p-0"><ul className="divide-y divide-border">{wa.batches.map((b) => (
              <li key={b.batchId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-sm">
                <span className="min-w-0 flex-1"><b>{b.template}</b> · {stamp(b.at)}{b.lastError ? <span className="block text-xs text-danger">{b.lastError}</span> : null}</span>
                <span className="num text-xs">{b.sent} envoyé(s){b.pending ? ` · ${b.pending} en cours` : ""}{b.failed ? ` · ${b.failed} en échec` : ""}</span>
              </li>
            ))}</ul></Card>
          </>)}
        </div>
      </div>
    </>
  );
}
