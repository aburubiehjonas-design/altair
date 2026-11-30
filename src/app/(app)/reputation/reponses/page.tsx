import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { LANGUAGES, LEVELS, REPLY_ACTIONS, TEMPLATE_PLACEHOLDERS, TONES, buildReplyDraft, languageLabel, replyActionLabel, toneLabel, type EffectivePolicy, type PolicyOrigin } from "@/lib/reputation/rules";
import { getReputationPolicy, reviewAssignees } from "@/lib/services/reputation-policy";
import { mailboxSummary } from "@/lib/services/mail";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { saveReputationPolicyAction } from "../actions";

export const metadata: Metadata = { title: "Règles de réponse aux avis" };
const area = "min-h-20 w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-base lg:text-sm";
const ORIGIN: Record<PolicyOrigin, string> = { etablissement: "établissement", organisation: "organisation", defaut: "défaut" };
const NOTICE = "Les réponses sont préparées à partir de modèles (sans IA : l'assistant IA n'est pas activé). ALTAIR ne publie rien sur Google, Meta ni Tripadvisor : l'accès aux API n'est pas accordé.";
const SAMPLE = { 5: "Excellent dîner, merci !", 4: "Très bon repas, service agréable", 3: "Correct mais un peu d'attente", 2: "Service lent et plats froids", 1: "Très déçu : attente interminable et addition trop chère" } as const;

export default async function ReplyRulesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("reviews.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const manage = hasPermission(s.ctx.role, "reviews.manage");
  // Le réglage de l'organisation n'est proposé qu'à un accès à tous les établissements avec le droit de gérer les avis.
  const orgAllowed = manage && s.ctx.establishmentIds === null;
  const raw = typeof sp.c === "string" ? sp.c : "";
  const fallback = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0] ?? null;
  const est = scope.establishments.find((e) => e.id === raw) ?? (orgAllowed ? null : fallback);
  if (!est && !orgAllowed) return <EmptyState title="Aucun établissement accessible" />;
  const target = est?.id ?? null;
  const p = await getReputationPolicy(s.ctx, target);
  const people = manage ? await reviewAssignees(s.ctx, target) : [];
  const mail = await mailboxSummary(s.ctx.organizationId);
  const eff = p.effective, parent = p.parent, own = p.own;
  const estName = est?.name ?? "votre établissement";
  const signature = p.signature || `L'équipe de ${estName}`;
  const tab = (on: boolean) => `inline-flex h-10 shrink-0 items-center rounded-full border px-3 text-xs font-medium lg:h-8 ${on ? "border-accent bg-accent-soft" : "border-border hover:border-accent"}`;
  const preview = (n: 1 | 2 | 3 | 4 | 5, pol: EffectivePolicy) => buildReplyDraft({ rating: n, author: "Marie Dupont", text: SAMPLE[n] }, {
    establishment: estName, signature, action: pol.levels[n].action, template: pol.levels[n].template, tone: pol.tone, language: pol.language, forbiddenWords: pol.forbiddenWords,
  });
  const mailState = s.org?.isDemo ? "Organisation de démonstration : aucun e-mail n'est envoyé, l'alerte reste dans ALTAIR (cloche)."
    : mail.active ? `Boîte d'envoi active (${mail.address}) : l'alerte 1 ★ part aussi par e-mail si l'option est cochée.`
      : "Boîte d'envoi non configurée : alerte dans ALTAIR seulement (cloche et centre d'alertes).";
  return (
    <>
      <PageHeader eyebrow={`ALTAIR Réputation · ${est ? est.name : "Organisation"}`} title="Règles de réponse aux avis"
        description="Pour chaque note, ce qu'ALTAIR fait quand un avis arrive : brouillon de remerciement, demande de retour, transmission à un responsable ou alerte immédiate à la direction." />
      <div className="mb-4"><Alert tone="info" title={NOTICE} /></div>
      <nav aria-label="Niveau du réglage" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:px-0">
        {orgAllowed && <Link href="/reputation/reponses?c=organisation" aria-current={!est ? "page" : undefined} className={tab(!est)}>Organisation (défaut)</Link>}
        {scope.establishments.map((e) => <Link key={e.id} href={`/reputation/reponses?c=${e.id}`} aria-current={est?.id === e.id ? "page" : undefined} className={tab(est?.id === e.id)}>{e.name}</Link>)}
      </nav>
      <p className="mb-4 text-sm text-muted">{est ? "Champ vide : la valeur de l'organisation (ou le défaut) s'applique." : "Champ vide : le défaut d'ALTAIR s'applique. Chaque établissement peut ensuite avoir ses propres règles."}</p>

      {manage ? (
        <ActionForm action={saveReputationPolicyAction} hidden={{ establishmentId: target ?? "" }} submit="Enregistrer les règles"
          buttonClass="inline-flex h-11 items-center rounded-xl bg-accent px-4 text-sm font-semibold text-white disabled:opacity-50 lg:h-10">
          <Card>
            <CardTitle hint={`Marqueurs possibles dans un modèle : ${TEMPLATE_PLACEHOLDERS.join(", ")}. Sans modèle, ALTAIR utilise son texte selon le ton et la langue.`}>Action par note</CardTitle>
            <ul className="space-y-5">{LEVELS.map((n) => (
              <li key={n} className="grid gap-3 lg:grid-cols-[120px_1fr_1fr]" data-level={n}>
                <p className="text-sm font-semibold">{n} ★</p>
                <div className="min-w-0 space-y-2">
                  <Label htmlFor={`action_${n}`}>Action</Label>
                  <Select id={`action_${n}`} name={`action_${n}`} defaultValue={own?.levels?.[String(n) as "1"]?.action ?? ""}>
                    <option value="">Hériter ({replyActionLabel(parent.levels[n].action)}, {ORIGIN[parent.levels[n].origin]})</option>
                    {REPLY_ACTIONS.map((a) => <option key={a.code} value={a.code}>{a.label}</option>)}
                  </Select>
                  <Label htmlFor={`template_${n}`}>Modèle personnalisé (facultatif)</Label>
                  <textarea id={`template_${n}`} name={`template_${n}`} maxLength={1000} defaultValue={own?.levels?.[String(n) as "1"]?.template ?? ""} className={area} placeholder="Ex. : Merci {prenom} pour votre visite à {etablissement} !" />
                </div>
                <div className="min-w-0">
                  <p className="mb-1 text-xs text-muted">Aperçu enregistré ({replyActionLabel(eff.levels[n].action).toLowerCase()}) sur un avis fictif :</p>
                  <PreviewText {...preview(n, eff)} />
                </div>
              </li>
            ))}</ul>
          </Card>
          <Card>
            <CardTitle>Ton, langue et mots interdits</CardTitle>
            <div className="grid gap-3 lg:grid-cols-2">
              <div><Label htmlFor="tone">Ton</Label><Select id="tone" name="tone" defaultValue={own?.tone ?? ""}>
                <option value="">Hériter ({toneLabel(parent.tone)})</option>{TONES.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}</Select></div>
              <div><Label htmlFor="language">Langue des réponses</Label><Select id="language" name="language" defaultValue={own?.language ?? ""}>
                <option value="">Hériter ({languageLabel(parent.language)})</option>{LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</Select>
                <p className="mt-1 text-xs text-muted">Langue choisie ici : ALTAIR ne détecte pas la langue de l&apos;avis.</p></div>
            </div>
            <div className="mt-3">
              <Label htmlFor="forbiddenWords">Mots interdits (un par ligne)</Label>
              <textarea id="forbiddenWords" name="forbiddenWords" defaultValue={(own?.forbiddenWords ?? []).join("\n")} className={area} placeholder={"gratuit\nremboursement"} />
              {est && <label className="mt-1 flex items-center gap-2 text-sm"><input type="checkbox" name="forbiddenInherit" defaultChecked={own?.forbiddenWords == null} className="h-5 w-5" /> Utiliser la liste de l&apos;organisation{parent.forbiddenWords.length ? ` (${parent.forbiddenWords.join(", ")})` : " (vide)"}</label>}
              <p className="mt-1 text-xs text-muted">Mot entier, sans tenir compte des accents ni des majuscules. Un brouillon qui contient un mot interdit ne peut pas être copié ni enregistré tant qu&apos;il n&apos;est pas corrigé.</p>
            </div>
          </Card>
          <Card>
            <CardTitle>Alertes et transmission</CardTitle>
            <div className="grid gap-3 lg:grid-cols-2">
              <div><Label htmlFor="emailAlerts">Prévenir aussi par e-mail (alerte 1 ★)</Label>
                <Select id="emailAlerts" name="emailAlerts" defaultValue={own?.emailAlerts === true ? "oui" : own?.emailAlerts === false ? "non" : ""}>
                  <option value="">Hériter ({parent.emailAlerts ? "oui" : "non"})</option><option value="oui">Oui</option><option value="non">Non</option></Select>
                <p className="mt-1 text-xs text-muted" data-mail-state>{mailState}</p></div>
              <div><Label htmlFor="escalateTo">Responsable désigné (règle « transmettre »)</Label>
                <Select id="escalateTo" name="escalateTo" defaultValue={own?.escalateTo ?? ""}>
                  <option value="">{est && parent.escalateTo ? "Hériter du responsable de l'organisation" : "Aucun : les gérants de l'établissement sont prévenus"}</option>
                  {people.map((u) => <option key={u.id} value={u.id}>{u.displayName}</option>)}</Select>
                <p className="mt-1 text-xs text-muted">Alerte immédiate : propriétaires, administrateurs et direction ayant accès à l&apos;établissement, sauf la personne qui saisit l&apos;avis. Seulement pour un avis daté de moins de 7 jours.</p></div>
            </div>
            {est && <div className="mt-3"><Label htmlFor="signature">Signature des réponses</Label><Input id="signature" name="signature" defaultValue={p.signature ?? ""} maxLength={200} placeholder={`L'équipe de ${est.name}`} /></div>}
          </Card>
        </ActionForm>
      ) : (
        <Card>
          <CardTitle>Règles appliquées</CardTitle>
          <ul className="space-y-3">{LEVELS.map((n) => (
            <li key={n} className="text-sm" data-level={n}><span className="font-semibold">{n} ★</span> : {replyActionLabel(eff.levels[n].action)} <Badge tone="neutral">{ORIGIN[eff.levels[n].origin]}</Badge></li>
          ))}</ul>
          <p className="mt-3 text-sm">Ton : {toneLabel(eff.tone)} · Langue : {languageLabel(eff.language)} · Mots interdits : {eff.forbiddenWords.length ? eff.forbiddenWords.join(", ") : "aucun"}</p>
          <p className="mt-1 text-xs text-muted" data-mail-state>{mailState}</p>
        </Card>
      )}
    </>
  );
}

function PreviewText({ text, blocked }: { text: string; blocked: string[] }) {
  return (
    <div>
      <p className="whitespace-pre-line rounded-xl border border-border bg-surface-2 px-3 py-2 text-xs">{text}</p>
      {blocked.length > 0 && <p className="mt-1 text-xs text-danger">Mot interdit dans ce brouillon : « {blocked.join(" », « ")} ».</p>}
    </div>
  );
}
