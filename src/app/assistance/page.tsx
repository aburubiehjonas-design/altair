import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, Value } from "@/components/legal/legal-page";
import { EDITOR } from "@/lib/site/legal";
import { formatPhone } from "@/lib/contact";
import { STORE_APPS } from "@/lib/pwa/store-apps";
import { telHref } from "@/components/purchasing/order-mail-notice";

export const metadata: Metadata = {
  title: "Assistance",
  description:
    "Aide et contact ALTAIR : connexion, mot de passe oublié, applications HACCP, Planning, Pointeuse, Commande et Marketing, suppression du compte et des données.",
  alternates: { canonical: "/assistance" },
};

/**
 * Page d'assistance (v0.499) : adresse « Support URL » des 5 applications sur l'App Store et Google Play.
 * Apple a refusé /decouvrir (règle 1.5, 16/12/2026) : il faut une page qui dit comment poser une question et obtenir de l'aide.
 * Aucun lien de création de compte (règle Apple 3.1.1) : la page s'ouvre aussi dans les applications.
 */
export default function AssistancePage() {
  const e = EDITOR;
  const mail = e.email;
  const phone = formatPhone(e.phone);
  return (
    <LegalPage title="Assistance" dated={false}>
      <section data-support-contact>
        <h2>Nous contacter</h2>
        <p>
          Une question, un problème dans une application ou sur le site : écrivez-nous, nous vous répondons par e-mail.
        </p>
        <ul>
          <li>
            E-mail :{" "}
            {mail ? (
              <a
                href={`mailto:${mail}?subject=${encodeURIComponent("Assistance ALTAIR")}`}
                className="text-accent hover:underline"
              >
                {mail}
              </a>
            ) : (
              <Value v={null} what="e-mail de contact" />
            )}
          </li>
          <li>
            Téléphone :{" "}
            {phone ? (
              <a href={telHref(phone)} className="text-accent hover:underline" data-support-phone>
                {phone}
              </a>
            ) : (
              <Value v={null} what="téléphone" />
            )}
          </li>
          <li>
            Éditeur : {e.name}, <Value v={e.address} what="adresse du siège" />
          </li>
        </ul>
        <p>
          Indiquez le nom de votre restaurant, l&apos;application concernée (et iPhone, iPad ou Android) et, si
          possible, une capture d&apos;écran.
        </p>
        <p data-support-idees>
          Une idée pour ALTAIR ? Écrivez-nous :{" "}
          {mail ? (
            <a
              href={`mailto:${mail}?subject=${encodeURIComponent("Idée pour ALTAIR")}`}
              className="text-accent hover:underline"
            >
              {mail}
            </a>
          ) : (
            <Value v={null} what="e-mail de contact" />
          )}
          , voir l&apos;
          <a href="/cgu#article-14" className="text-accent hover:underline">
            article 14 des CGU
          </a>
          .
        </p>
      </section>
      <section data-support-faq>
        <h2>Questions fréquentes</h2>
<<<<<<< HEAD
        <h3>Comment me connecter ?</h3>
=======
        <h3 className="mt-4 mb-1 font-semibold">Comment me connecter ?</h3>
>>>>>>> origin/main
        <p>
          Avec l&apos;e-mail (ou le nom d&apos;utilisateur) et le mot de passe de votre compte ALTAIR. Salarié : votre
          responsable vous donne vos identifiants, ou un code pour appairer l&apos;appareil du restaurant (HACCP,
          Pointeuse, Commande).
        </p>
<<<<<<< HEAD
        <h3>J&apos;ai oublié mon mot de passe</h3>
=======
        <h3 className="mt-4 mb-1 font-semibold">J&apos;ai oublié mon mot de passe</h3>
>>>>>>> origin/main
        <p>
          Demandez un lien sur la page{" "}
          <Link href="/mot-de-passe-oublie" className="text-accent hover:underline">
            Mot de passe oublié
          </Link>{" "}
          : il arrive par e-mail et reste valable une heure. Rien reçu ? Regardez les indésirables, ou demandez un lien
          à votre responsable : il le crée depuis Équipe et accès.
        </p>
<<<<<<< HEAD
        <h3>L&apos;application affiche « Pas de connexion »</h3>
=======
        <h3 className="mt-4 mb-1 font-semibold">L&apos;application affiche « Pas de connexion »</h3>
>>>>>>> origin/main
        <p>
          Vérifiez le Wi-Fi ou les données mobiles : la page revient dès que la connexion est rétablie. Les relevés
          HACCP et les pointages faits sans réseau restent sur l&apos;appareil, puis partent tout seuls.
        </p>
<<<<<<< HEAD
        <h3>Je ne vois pas un module</h3>
=======
        <h3 className="mt-4 mb-1 font-semibold">Je ne vois pas un module</h3>
>>>>>>> origin/main
        <p>
          Chaque application n&apos;ouvre que son module, et seulement si votre responsable vous en a donné
          l&apos;accès.
        </p>
<<<<<<< HEAD
        <h3 id="supprimer-mon-compte">Supprimer mon compte et mes données</h3>
=======
        <h3 id="supprimer-mon-compte" className="mt-4 mb-1 font-semibold">
          Supprimer mon compte et mes données
        </h3>
>>>>>>> origin/main
        <ul>
          <li>
            Salarié : ouvrez Mon compte, puis « Supprimer mon compte » tout en bas. Votre accès s&apos;arrête aussitôt.
            Téléchargez d&apos;abord vos bulletins et vos contrats.
          </li>
          <li>Propriétaire du restaurant : ouvrez Réglages › Journal et données › Fermer mon compte.</li>
          <li>Vous n&apos;arrivez plus à vous connecter : écrivez-nous.</li>
        </ul>
        <p>
          Le détail de ce qui est effacé ou gardé est dans la{" "}
          <Link href="/confidentialite" className="text-accent hover:underline">
            politique de confidentialité
          </Link>
          .
        </p>
      </section>
      <section>
        <h2>Les applications ALTAIR</h2>
        <ul>
          {STORE_APPS.map((a) => (
            <li key={a.code}>
              <strong>{a.storeName}</strong> : {a.summary}
            </li>
          ))}
        </ul>
        <p>Sans achat intégré ni publicité. Elles fonctionnent sur iPhone, iPad et Android.</p>
        {/* Audit 60 métiers A-27 (v0.552) : nom du compte développeur affiché par les stores. */}
        <p data-store-publisher>
          Sur l&apos;App Store et Google Play, l&apos;éditeur affiché est « KLENCIO » et le vendeur AJM : c&apos;est le
          compte développeur de la société AJM, qui édite ALTAIR. Ce sont bien les applications officielles.
        </p>
      </section>
    </LegalPage>
  );
}
