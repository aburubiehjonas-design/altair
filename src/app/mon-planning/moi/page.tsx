import { headers } from "next/headers";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { requirePage } from "@/lib/auth/session";
import { mustChangePassword } from "@/lib/services/team/own-password";
import { myProfile } from "@/lib/services/team/employee-space";
import { initials } from "@/lib/team/emargement";
import { otherToolsHref } from "@/lib/team/my-space";
import { myMissingFields } from "@/lib/services/account/onboarding";
import { CompleteMyFile } from "./complete-file";
import { logged } from "@/lib/fallback";
import { Avatar, photoUrl } from "@/components/shell/avatar";
import { SettingsPage } from "@/components/ui/settings-list";
import { NotLinked } from "@/components/team/my-space/not-linked";
import { AvantDixHuitAns, MonContrat, MonIdentite, MaSante } from "./fiche-contrat";
import { MesCoordonnees } from "./fiche-coordonnees";
import { card } from "./fiche-commun";
import { AideEtIdees, Connexion, MonTravail } from "./reglages-moi";

export const metadata = { title: "Moi" };

/** « Mon espace », onglet Moi (v0.276) : contrat, identité, coordonnées, santé au travail, mot de passe. */
export default async function MyProfilePage() {
  const s = await requirePage("self.view");
  const p = await myProfile(s.ctx);
  const other = otherToolsHref(s.ctx, storeAppFromUserAgent((await headers()).get("user-agent")));
  // Mot de passe donné par le responsable : le bandeau mène ici, sur le formulaire déjà ouvert.
  const toChoose = await mustChangePassword(s.user.id).catch(logged("mon-planning/moi", false));
  // Audit 360° (chantier 18, tour 3) : une liste par sujet, comme Mon compte, au lieu de huit cartes l'une sous l'autre.
  const accountGroup = <Connexion user={s.user} assistance={!!s.assistance} toChoose={toChoose} />;
  const helpGroup = <AideEtIdees />;
  if (!p)
    return (
      <>
        <NotLinked title="Moi" />
        <SettingsPage className="mt-6">
          {accountGroup}
          {helpGroup}
        </SettingsPage>
      </>
    );
  const e = p.employee,
    c = p.current;
  const missing = (await myMissingFields(s.ctx).catch(logged("mon-planning/moi", null))) ?? [];
  return (
    <>
      <header className={`${card} mb-6 flex flex-wrap items-center gap-4`} data-identity>
        <Avatar
          initials={initials(e.firstName, e.lastName)}
          photo={photoUrl(s.user.id, s.user.photoAt)}
          className="h-14 w-14 text-lg"
        />
        {/* Très gros caractères : le nom passe sous la photo au lieu de se couper au milieu. */}
        <div className="min-w-0 flex-[1_1_9rem]">
          <h1 className="text-h3 font-bold tracking-[-0.02em] text-fg [overflow-wrap:anywhere]">
            {e.firstName} {e.lastName}
          </h1>
          <p className="text-sm text-muted [overflow-wrap:anywhere]">
            {[c?.position, e.team, p.establishmentName].filter(Boolean).join(" · ")}
          </p>
        </div>
      </header>
      {missing.length > 0 && !e.archivedAt && (
        <CompleteMyFile missing={missing} known={{ postalCode: e.postalCode, city: e.city }} />
      )}
      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <div className="space-y-6">
          <MonTravail other={other} />
          {accountGroup}
          {helpGroup}
        </div>
        <section aria-labelledby="ma-fiche">
          <h2 id="ma-fiche" className="mb-2 px-1 text-lead font-semibold text-fg">
            Ma fiche
          </h2>
          <div className="space-y-4">
            <MonContrat p={p} />
            <AvantDixHuitAns p={p} />
            <MonIdentite p={p} />
            <MesCoordonnees e={e} />
            <MaSante e={e} />
          </div>
        </section>
      </div>
    </>
  );
}
