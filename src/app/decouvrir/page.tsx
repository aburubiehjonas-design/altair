import { offerShown } from "@/lib/billing/switch";
import type { Metadata } from "next";
import { sitePageMeta } from "@/lib/site/social";
import { ClearAfterLogout } from "@/components/site/clear-after-logout";
import { FinalCta } from "@/components/site/parts";
import { siteSignupOpen } from "@/lib/site/signup";
import { siteLaunchPlaces } from "@/lib/site/launch";
import {
  Accroche,
  Philosophie,
  Ecosysteme,
  Tarifs,
  Applications,
  Metiers,
  IaLtair,
  Groupes,
  Demonstration,
  Confiance,
  Questions,
} from "./accueil-parties";

export const metadata: Metadata = sitePageMeta({
  title: "ALTAIR, logiciel de restaurant tout-en-un : HACCP, planning",
  description:
    "Logiciel de restaurant : HACCP, planning, pointeuse, commandes, stocks, fiches techniques, avis Google et finances, sur ordinateur, tablette et téléphone.",
  path: "/",
  absolute: true,
});

/** Accueil du site public (affiché sur « / » pour un visiteur sans session, cf. src/proxy.ts). */
export default async function SiteHome() {
  const [signupOpen, places] = await Promise.all([siteSignupOpen(), offerShown() ? siteLaunchPlaces() : null]);
  const start = signupOpen
    ? { href: "/inscription", label: "Créer mon compte" }
    : { href: "/login", label: "Se connecter" };
  return (
    <>
      <ClearAfterLogout />
      {/* L'introduction animée (voile marine + logo, 1,7 s) a été retirée en v0.566 : elle masquait l'accueil à chaque visite. */}
      <Accroche start={start} />
      <Philosophie />
      <Ecosysteme />
      {offerShown() && <Tarifs signupOpen={signupOpen} places={places} />}
      <Applications />
      <Metiers />
      <IaLtair />
      <Groupes />
      <Demonstration />
      <Confiance />
      <Questions />
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
