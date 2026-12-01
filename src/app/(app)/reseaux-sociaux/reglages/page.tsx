import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { SOCIAL_NETWORKS } from "@/lib/social/rules";
import { getMetaStatus, getSocialSettings } from "@/lib/services/social";
import { ScopeFilter } from "@/components/shell/period-filter";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { connectMetaAction, disconnectMetaAction, saveSettingsAction } from "../actions";

export const metadata: Metadata = { title: "Publication automatique" };
const box = "h-5 w-5 shrink-0";
const row = "flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-xl border border-border bg-surface-2/60 p-3";
const small = "inline-flex h-11 items-center rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold text-danger shadow-xs hover:border-danger hover:bg-surface-2 disabled:opacity-50 lg:h-9";

export default async function SocialSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const connect = hasPermission(s.ctx, "connect.manage");
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <PageHeader title="Publication automatique" description="Aucun établissement accessible." />;
  const [st, meta] = await Promise.all([getSocialSettings(s.ctx, est.id), getMetaStatus(s.ctx, est.id)]);
  return (
    <>
      <PageHeader eyebrow="Réseaux sociaux" title="Automatique et connexion" description="Ce qu'ALTAIR prépare tout seul pour cet établissement, et la connexion à Instagram et Facebook."
        actions={scope.establishments.length > 1 ? <ScopeFilter action="/reseaux-sociaux/reglages" establishments={scope.establishments} selected={est.id} from={scope.period.from} to={scope.period.to} allowAll={false} /> : undefined} />
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle hint="Tout est désactivé au départ. Les visuels sont dessinés aux couleurs de votre charte du Studio.">Préparation automatique</CardTitle>
          <ActionForm action={saveSettingsAction} hidden={{ establishmentId: est.id }} submit="Enregistrer" className="space-y-3">
            <fieldset disabled={!manage} className="space-y-3">
              <label className={row}><input type="checkbox" name="autoMenu" defaultChecked={st.autoMenu} className={box} />
                <span className="min-w-0 flex-1 basis-[calc(100%-2.5rem)] text-sm leading-relaxed"><b>Menu du jour</b> : dès qu&apos;un visuel « Menu du jour » est enregistré dans le Studio dans la journée, il est publié à</span>
                <Input aria-label="Heure du menu du jour" type="time" name="menuTime" defaultValue={st.menuTime} className="ml-8 w-36" /></label>
              <label className={row}><input type="checkbox" name="autoEvents" defaultChecked={st.autoEvents} className={box} />
                <span className="min-w-0 flex-1 basis-[calc(100%-2.5rem)] text-sm leading-relaxed"><b>Événements et fermetures exceptionnelles</b> : nouveau visuel « Événement » du Studio, et fermeture d&apos;une journée entière notée dans le calendrier des réservations, annoncée</span>
                <Input aria-label="Jours avant la fermeture" type="number" min={0} max={14} name="closureDaysBefore" defaultValue={st.closureDaysBefore} className="ml-8 w-20" /><span className="text-sm">jour(s) avant, à</span>
                <Input aria-label="Heure des événements" type="time" name="eventTime" defaultValue={st.eventTime} className="w-36 max-sm:ml-8" /></label>
              <label className={row}><input type="checkbox" name="autoReviews" defaultChecked={st.autoReviews} className={box} />
                <span className="min-w-0 flex-1 basis-[calc(100%-2.5rem)] text-sm leading-relaxed"><b>Beaux avis</b> : avis de Réputation avec un texte, note au moins</span>
                <Select aria-label="Note minimale" name="reviewMinRating" defaultValue={String(st.reviewMinRating)} className="ml-8 w-24"><option value="5">5 ★</option><option value="4">4 ★</option></Select>
                <span className="text-sm">au plus un par jour, à</span>
                <Input aria-label="Heure des avis" type="time" name="reviewTime" defaultValue={st.reviewTime} className="w-36 max-sm:ml-8" /></label>
              <fieldset><legend className="mb-1.5 text-[13px] font-medium text-fg/90">Réseaux</legend>
                <div className="flex flex-wrap gap-4">{SOCIAL_NETWORKS.map((n) => (
                  <label key={n.code} className="flex items-center gap-2 text-sm"><input type="checkbox" name="networks" value={n.code} defaultChecked={st.networks.includes(n.code)} className={box} />{n.label}</label>
                ))}</div>
              </fieldset>
              <label className="flex items-start gap-2.5 text-sm leading-5"><input type="checkbox" name="requireApproval" defaultChecked={st.requireApproval} className={box} />Me demander de valider chaque publication préparée automatiquement (conseillé au début)</label>
              <label className="flex items-start gap-2.5 text-sm leading-5"><input type="checkbox" name="autoBestTimes" defaultChecked={st.autoBestTimes} className={box} />Publier les événements et les avis au meilleur horaire calculé pour chaque jour (voir Idées et horaires) plutôt qu&apos;aux heures fixes ci-dessus</label>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5 text-sm leading-relaxed">
                <span>Anti-répétition : au plus</span>
                <Input aria-label="Publications par jour au plus" type="number" min={1} max={5} name="maxPostsPerDay" defaultValue={st.maxPostsPerDay} className="w-20" />
                <span>publication(s) par jour, et</span>
                <Input aria-label="Jours entre deux publications du même sujet" type="number" min={0} max={90} name="repeatDays" defaultValue={st.repeatDays} className="w-20" />
                <span>jour(s) au moins avant de republier le même plat ou le même sujet.</span>
              </div>
              <div><Label htmlFor="hashtags">Hashtags ajoutés à chaque publication</Label>
                <Input id="hashtags" name="hashtags" defaultValue={st.hashtags ?? ""} placeholder="#bistrot #paris11 #faitmaison" /></div>
            </fieldset>
          </ActionForm>
          <p className="mt-3 text-xs text-muted">Seuls le prénom et l&apos;initiale d&apos;un client apparaissent sur un avis publié. Un menu enregistré après 14 h 30 n&apos;est pas publié automatiquement.</p>
        </Card>
        <Card data-meta-connection>
          <CardTitle>Instagram et Facebook (Meta)</CardTitle>
          {meta.state === "connected" ? (
            <div className="space-y-2 text-sm">
              <p><Badge tone="success">Connectée</Badge> Page « {meta.pageName} »{meta.igUsername ? <>, Instagram @{meta.igUsername}</> : " (aucun compte Instagram professionnel relié)"} · jeton ••••{meta.tokenHint}</p>
            </div>
          ) : (
            <Alert tone="warning" title={meta.state === "error" ? `Connexion refusée par Meta : ${meta.lastError ?? "erreur"}` : "En attente d'accès Meta"}>
              Pour publier, Meta exige une application Meta validée (permissions de publication Instagram et de gestion de la page), un compte Instagram professionnel relié à la page Facebook, puis un jeton de page.
              En attendant, ALTAIR prépare, planifie et fait valider les publications : elles partiront à leur heure dès que la page sera reliée ici.
            </Alert>
          )}
          {connect ? (
            <div className="mt-4 space-y-4">
              <ActionForm action={connectMetaAction} hidden={{ establishmentId: est.id }} submit={meta.state === "connected" ? "Remplacer le jeton" : "Relier la page"} pending="Vérification auprès de Meta…" reset>
                <div><Label htmlFor="pageId" required>Identifiant de la page Facebook</Label><Input id="pageId" name="pageId" inputMode="numeric" required autoComplete="off" /></div>
                <div><Label htmlFor="token" required>Jeton d&apos;accès de la page</Label><Input id="token" name="token" type="password" required autoComplete="off" />
                  <p className="text-xs text-muted">Collé ici seulement, chiffré sur le serveur, jamais affiché ensuite (4 derniers caractères).</p></div>
              </ActionForm>
              {meta.state !== "awaiting" && <ActionForm action={disconnectMetaAction} hidden={{ establishmentId: est.id }} submit="Retirer la connexion" confirm="Retirer la connexion Meta ? Le jeton est effacé." buttonClass={small} className="space-y-0" />}
            </div>
          ) : <p className="mt-3 text-xs text-muted">Seul un propriétaire ou un administrateur peut relier la page.</p>}
        </Card>
      </div>
    </>
  );
}
