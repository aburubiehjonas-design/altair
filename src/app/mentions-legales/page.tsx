import type { Metadata } from "next";
import { LegalPage, Value } from "@/components/legal/legal-page";
import { EDITOR, HOST } from "@/lib/site/legal";
import { formatPhone } from "@/lib/contact";

export const metadata: Metadata = {
  title: "Mentions légales",
  description:
    "Éditeur, hébergeur et contact d'ALTAIR, logiciel de gestion de restaurant : société AJM, siège, immatriculation, téléphone et e-mail.",
  alternates: { canonical: "/mentions-legales" },
};

/** Mentions légales (LCEN, loi n° 2004-575 du 21 juin 2004, art. 1-1 et 6 ; v0.412, audit REG-001). */
export default function MentionsLegalesPage() {
  const e = EDITOR;
  return (
    <LegalPage title="Mentions légales">
      <section>
        <h2>Éditeur</h2>
        <ul>
          <li>
            {e.name}, <Value v={e.form} what="forme juridique" />, au capital de{" "}
            <Value v={e.capital} what="capital social" />
          </li>
          <li>
            Immatriculation : <Value v={e.registration} what="SIREN ou numéro RCS" />
          </li>
          <li>
            TVA intracommunautaire : <Value v={e.vatNumber} what="numéro de TVA" />
          </li>
          <li>
            Siège : <Value v={e.address} what="adresse du siège" />
          </li>
          <li>
            Téléphone : <Value v={formatPhone(e.phone) || null} what="téléphone" /> · E-mail :{" "}
            <Value v={e.email} what="e-mail de contact" />
          </li>
          <li>
            Directeur de la publication : <Value v={e.publicationDirector} what="nom du directeur de la publication" />
          </li>
        </ul>
      </section>
      <section>
        <h2>Hébergeur</h2>
        <ul>
          <li>
            {HOST.name}, {HOST.detail}
          </li>
          <li>
            {HOST.address} · Téléphone : {HOST.phone}
          </li>
        </ul>
      </section>
      <section>
        <h2>Propriété</h2>
        <p>
          ALTAIR (logiciel, code, nom, logo, textes et design) appartient à la société {e.name}. Toute reproduction ou
          utilisation sans son accord écrit est interdite (Code de la propriété intellectuelle, art. L122-4 et L335-2).
          Les données saisies par un restaurant restent les siennes.
        </p>
      </section>
      <section>
        <h2>Données personnelles</h2>
        <p>
          Voir la{" "}
          <a href="/confidentialite" className="text-accent hover:underline">
            politique de confidentialité
          </a>
          .
        </p>
      </section>
    </LegalPage>
  );
}
