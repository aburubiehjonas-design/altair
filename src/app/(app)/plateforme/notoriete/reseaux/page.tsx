import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { readPromotion } from "@/lib/services/platform/promotion";
import { ActionForm } from "@/components/ui/action-form";
import { CopyButton } from "@/components/ui/copy-button";
import { PhoneFold } from "@/components/ui/phone-fold";
import { Badge, Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";
import { HANDLE, NETWORKS, POSTS, postId } from "@/lib/platform/promotion-kit";
import { insecables } from "@/lib/format/insecables";
import { todayParis } from "@/lib/web/scope";
import { saveSocialsAction, setActionDoneAction } from "../actions";

export const generateMetadata = platformMetadata("Administration ALTAIR · Réseaux sociaux d'ALTAIR");
export const dynamic = "force-dynamic";

const NETWORK_LABEL = Object.fromEntries(NETWORKS.map((n) => [n.key, n.label]));
const postText = (p: (typeof POSTS)[number]) => `${p.hook}\n\n${p.caption}\n\n👉 ${p.link}\n\n${p.hashtags}`;

/** Faire connaître ALTAIR › Réseaux sociaux : comptes d'ALTAIR, textes de profil, calendrier prêt à publier. */
export default async function NotorieteReseauxPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const promo = await readPromotion();
  const isDone = (p: (typeof POSTS)[number]) => Boolean(promo.done[postId(p)]);
  const doneCount = POSTS.filter(isDone).length;
  const weeks = [...new Set(POSTS.map((p) => p.week))];
  /** Ouvertes au téléphone : la première semaine pas finie, et celle qu'on vient de cocher (elle ne se replie pas sous le doigt). */
  const current = POSTS.find((p) => !isDone(p))?.week ?? weeks[0];
  const today = todayParis();
  const isOpen = (w: number) => w === current || POSTS.some((p) => p.week === w && promo.done[postId(p)] === today);
  return (
    <div className="grid gap-6">
      <div className="grid items-start gap-6 lg:grid-cols-[380px_minmax(0,1fr)]">
        <Card data-promo-socials>
          <CardTitle hint="Affichés en bas du site public et annoncés à Google, qui relie ainsi la marque à ses comptes.">
            Comptes d&apos;ALTAIR
          </CardTitle>
          <ActionForm action={saveSocialsAction} submit="Enregistrer les comptes" pending="Enregistrement…">
            <div className="grid gap-3">
              {NETWORKS.map((n) => (
                <div key={n.key}>
                  <Label htmlFor={`social-${n.key}`}>{n.label}</Label>
                  <Input
                    id={`social-${n.key}`}
                    name={n.key}
                    type="text"
                    inputMode="url"
                    autoComplete="off"
                    maxLength={300}
                    defaultValue={promo.socials[n.key] ?? ""}
                    placeholder={`Adresse du profil ${n.label}`}
                  />
                </div>
              ))}
            </div>
          </ActionForm>
        </Card>

        <Card data-promo-profiles>
          <CardTitle hint="Même nom partout, pour que tout le monde retienne ALTAIR. Textes prêts à coller dans chaque profil.">
            Profils à créer
          </CardTitle>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
            <span className="min-w-0 flex-1 basis-40 text-sm">
              Nom du compte partout : <span className="font-semibold text-fg">{HANDLE}</span>
            </span>
            <CopyButton text={HANDLE} label="Copier le nom" />
          </div>
          <ul className="grid items-stretch gap-3 xl:grid-cols-2">
            {NETWORKS.map((n, i) => {
              // Dernière carte seule sur sa ligne : elle prend les deux colonnes.
              const alone = i === NETWORKS.length - 1 && i % 2 === 0;
              const linked = promo.socials[n.key];
              return (
                <li
                  key={n.key}
                  className={`flex flex-col gap-2 rounded-lg border border-border p-3 ${alone ? "xl:col-span-2" : ""}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-fg">{n.label}</span>
                      {linked ? <Badge tone="success">Relié</Badge> : <Badge tone="neutral">À créer</Badge>}
                    </span>
                    <a
                      href={linked ?? n.createUrl}
                      target="_blank"
                      rel="noopener"
                      className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-accent hover:underline lg:min-h-8"
                    >
                      {linked ? "Ouvrir le profil" : "Créer le compte"} <span className="sr-only">: {n.label}</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    </a>
                  </div>
                  <div className="flex flex-1 flex-col items-start gap-2 rounded-lg bg-surface-2 p-3 sm:flex-row">
                    <p className="min-w-0 flex-1 whitespace-pre-line text-sm text-fg">{insecables(n.bio)}</p>
                    <CopyButton text={n.bio} label="Copier la bio" />
                  </div>
                  <p className="text-xs text-muted">
                    {[...n.bio].length} caractères sur {n.bioMax} · {insecables(n.tip)}
                  </p>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>

      <Card data-promo-calendar>
        <CardTitle
          hint={insecables(
            "Trois publications par semaine pendant quatre semaines. « Copier » prend le texte complet : accroche, texte, lien et mots-dièse. Cochez chaque publication une fois en ligne.",
          )}
          action={
            <Badge tone={doneCount === POSTS.length ? "success" : "neutral"}>
              {doneCount} sur {POSTS.length} publiées
            </Badge>
          }
        >
          Calendrier de publications
        </CardTitle>
        <div className="grid gap-6">
          {weeks.map((w) => {
            const posts = POSTS.filter((p) => p.week === w);
            const n = posts.filter(isDone).length;
            return (
              <section key={w} data-promo-semaine={w}>
                <h3 className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-muted">
                  Semaine {w}
                  <span className="font-medium normal-case tracking-normal">
                    {n === posts.length ? "Tout est publié" : `${n} sur ${posts.length} publiées`}
                  </span>
                </h3>
                {isOpen(w) ? (
                  <WeekPosts posts={posts} done={promo.done} />
                ) : (
                  <PhoneFold label={`Voir la semaine ${w}`}>
                    <WeekPosts posts={posts} done={promo.done} />
                  </PhoneFold>
                )}
              </section>
            );
          })}
        </div>
      </Card>
    </div>
  );
}

function WeekPosts({ posts, done }: { posts: typeof POSTS; done: Record<string, string> }) {
  return (
    <ul className="grid gap-3 lg:grid-cols-3">
      {posts.map((p) => {
        const on = done[postId(p)];
        return (
          <li key={`${p.week}-${p.day}`} className="flex flex-col gap-2 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-fg">{p.day}</span>
              <span className="flex flex-wrap gap-1">
                {p.networks.map((k) => (
                  <Badge key={k} tone="info">
                    {NETWORK_LABEL[k]}
                  </Badge>
                ))}
              </span>
            </div>
            <p className="text-xs text-muted">{insecables(p.format)}</p>
            <p className="text-sm font-semibold text-fg">{insecables(p.hook)}</p>
            <p className="flex-1 text-sm text-fg">{insecables(p.caption)}</p>
            <p className="text-xs text-muted">{p.hashtags}</p>
            <div className="flex flex-wrap items-start justify-between gap-2">
              {on ? <Badge tone="success">Publiée le {on.split("-").reverse().join("/")}</Badge> : <span />}
              <span className="flex flex-wrap items-start justify-end gap-2">
                <CopyButton text={postText(p)} haut />
                <ActionForm
                  buttonClass="inline-flex h-11 items-center rounded-lg border border-border px-3 text-sm font-medium text-fg hover:border-accent lg:h-9"
                  action={setActionDoneAction}
                  hidden={{ id: postId(p), done: on ? "0" : "1" }}
                  submit={on ? "Remettre à publier" : "Marquer publiée"}
                  quoi={`semaine ${p.week}, ${p.day.toLowerCase()}`}
                  pending="Enregistrement…"
                />
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
