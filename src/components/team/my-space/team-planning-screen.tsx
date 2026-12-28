import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { publishedWeek } from "@/lib/services/team/employee-mon-planning";
import { requestMyEmployee } from "@/app/(app)/request-cache";
import { mySignatures } from "@/lib/services/team/signatures-signataire";
import { mondayOf } from "@/lib/team/planning";
import { isCalendarDay } from "@/lib/format/date-heure";
import { todayParis } from "@/lib/web/scope";
import { Alert, EmptyState, PageHeader } from "@/components/ui/primitives";
import { ChoixVue, Periode, VueJour, VueSemaine, type View } from "./team-planning-parties";

/**
 * Planning de l'équipe (vues Jour et Semaine) de l'espace salarié. Rendu dans « Mon espace » (/mon-planning/equipe,
 * audit RH RHP-07, v0.598) et encore à /moi pour les applications des stores qui n'ouvrent pas Mon espace.
 */
export async function TeamPlanningScreen({
  sp,
  base,
  signHref,
  title,
  description,
}: {
  sp: Record<string, string | undefined>;
  base: string;
  /** Page où se signent les documents en attente. */
  signHref: string;
  /** Titre de la page (audit RH du 21/12, RH-13 : « L'équipe » ne doit pas s'ouvrir sur « Bonjour … »). */
  title?: string;
  description?: string;
}) {
  const s = await requirePage("self.view");
  // Compte « Mon planning seulement » : son planning, pas celui des collègues (comme avant à /moi).
  if (isPlanningOnly(s.ctx)) redirect("/mon-planning");
  const today = todayParis();
  const date = sp.date && isCalendarDay(sp.date) ? sp.date : today;
  const view: View = sp.vue === "jour" || sp.vue === "semaine" ? sp.vue : ("shifts" as View);
  // v0.276 : « Mes shifts » est dans l'application « Mon espace » ; ici ne restent que les vues de l'équipe (Jour, Semaine).
  if (view === "shifts") redirect(`/mon-planning${sp.date && isCalendarDay(sp.date) ? `?date=${sp.date}` : ""}`);
  const me = await requestMyEmployee(s.ctx);
  if (!me) {
    return (
      <>
        <PageHeader eyebrow="Mon espace" title="Mon planning" />
        <EmptyState title="Votre compte n'est relié à aucune fiche salarié">
          L&apos;espace salarié affiche le planning publié, les documents et le profil d&apos;un salarié. Votre
          responsable ouvre cet accès depuis votre fiche (Équipe › fiche › Accès salarié).
        </EmptyState>
      </>
    );
  }
  const [w, signatures] = await Promise.all([publishedWeek(s.ctx, date), mySignatures(s.ctx)]);
  const toSign = signatures.filter((x) => x.status === "en_attente" && x.expiresAt > new Date()).length;
  const href = (d: string, v: View = view) => `${base}?vue=${v}&date=${d}`;
  const monday = mondayOf(date);
  const past = monday < mondayOf(today);
  // « Aujourd'hui » ne ramène nulle part quand la semaine affichée est déjà la bonne.
  const current = view === "semaine" ? monday === mondayOf(today) : date === today;
  return (
    <>
      <PageHeader
        eyebrow="Mon espace"
        title={title ?? `Bonjour ${me.firstName}`}
        description={description ?? "Votre planning publié par votre responsable."}
      />
      {toSign > 0 && (
        <div className="mb-4">
          <Alert tone="info" title={`${toSign} document${toSign > 1 ? "s" : ""} à signer`}>
            <Link href={signHref} className="text-accent underline">
              Les lire et les signer
            </Link>
          </Alert>
        </div>
      )}
      <ChoixVue view={view} date={date} href={href} />
      <Periode view={view} date={date} monday={monday} today={today} current={current} href={href} />

      {!w.published ? (
        <EmptyState title={past ? "Pas de planning publié" : "Planning pas encore publié"}>
          {past
            ? "Aucun planning n'a été publié pour cette semaine passée."
            : "Votre responsable n'a pas encore publié le planning de cette semaine."}
        </EmptyState>
      ) : (
        <>
          {/* Semaine passée : « Vérifiez vos horaires » n'appelle plus aucun geste. */}
          {w.changedAt && !past && (
            <div className="mb-4">
              <Alert tone="warning" title="Ce planning a été modifié depuis sa publication.">
                Vérifiez vos horaires.
              </Alert>
            </div>
          )}
          {view === "jour" && <VueJour w={w} date={date} />}
          {view === "semaine" && <VueSemaine w={w} monday={monday} today={today} />}
        </>
      )}
    </>
  );
}
