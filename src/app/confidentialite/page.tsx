import type { Metadata } from "next";
import { LegalPage, Value } from "@/components/legal/legal-page";
import { EDITOR, HOST, SUIVI_ERREURS_DEBUT_LABEL } from "@/lib/site/legal";

export const metadata: Metadata = {
  title: "Politique de confidentialité",
  description:
    "Quelles données ALTAIR traite, pourquoi, où elles vont, combien de temps elles sont gardées, et vos droits.",
  alternates: { canonical: "/confidentialite" },
};

/** Politique de confidentialité (RGPD art. 13 ; v0.412, audit REG-002 et REG-013). */
export default function PrivacyPage() {
  return (
    <LegalPage title="Politique de confidentialité d'ALTAIR">
      <section>
        <h2>1. Qui est responsable</h2>
        <ul>
          <li>
            <strong>Comptes ALTAIR</strong> (nom, e-mail, mot de passe, connexions) : l&apos;éditeur, {EDITOR.name} (
            <a href="/mentions-legales" className="text-accent hover:underline">
              mentions légales
            </a>
            ).
          </li>
          <li>
            <strong>Données que le restaurant enregistre</strong> sur ses salariés, clients et fournisseurs : le
            restaurant est responsable ; ALTAIR les traite pour lui, selon le{" "}
            <a href="/sous-traitance" className="text-accent hover:underline">
              contrat de sous-traitance
            </a>
            .
          </li>
        </ul>
        <p>
          Contact pour vos données : <Value v={EDITOR.email} what="e-mail de contact" />.
        </p>
      </section>
      <section>
        <h2>2. Données, raisons et bases légales</h2>
        <ul>
          <li>
            <strong>Compte</strong> : prénom, nom, e-mail, empreinte du mot de passe (jamais le mot de passe), rôle.
            Pour fournir le service (contrat).
          </li>
          <li>
            <strong>Sécurité</strong> : adresse IP, navigateur, tentatives refusées, journal des actions (qui a fait
            quoi et quand). Pour protéger les comptes et prouver les modifications (intérêt légitime).
          </li>
          <li>
            <strong>Restaurant</strong> : sociétés, établissements, achats, fournisseurs, stocks, recettes, relevés
            d&apos;hygiène. Pour le service (contrat) et les obligations d&apos;hygiène du restaurant (obligation
            légale).
          </li>
          <li>
            <strong>Salariés</strong>, si le restaurant les saisit : identité, contrat, planning, heures, absences,
            documents ; numéro de sécurité sociale et IBAN chiffrés. Pointage : signature, et photo seulement si le
            restaurant l&apos;active (au hasard ou à chaque pointage). Pour la gestion du personnel par le restaurant
            (contrat de travail, obligations légales).
          </li>
          <li>
            <strong>Clients du restaurant</strong>, si le restaurant les saisit ou s&apos;ils réservent en ligne :
            coordonnées, réservations, accords pour la newsletter, les SMS ou WhatsApp, allergies signalées (donnée de
            santé, utilisée seulement pour le service), avis. Le restaurant en est responsable ; ALTAIR les traite pour
            son compte (voir le contrat de sous-traitance).
          </li>
          <li>
            <strong>Mesure des e-mails d&apos;information</strong> : l&apos;ouverture (image invisible) et les clics ne
            sont mesurés que si le client l&apos;a accepté par une case séparée, comme le demande la CNIL pour les
            pixels de suivi. Chaque e-mail mesuré le dit et permet d&apos;arrêter la mesure en un clic, sans se
            désabonner. Sans cet accord, l&apos;e-mail part sans image ni lien suivi.
          </li>
        </ul>
        <p>
          Aucune publicité, aucune revente, aucune reconnaissance faciale. Seulement des cookies nécessaires au
          fonctionnement (connexion, appareil ou tablette reconnus, établissement choisi) ; aucun cookie de mesure
          d&apos;audience ni de publicité.
        </p>
      </section>
      <section>
        <h2>3. Où vont les données</h2>
        <ul>
          <li>
            <strong>Hébergement</strong> : {HOST.name}, France{HOST.datacenter ? ` (${HOST.datacenter})` : ""}.
          </li>
          <li>
            <strong>Suivi des pannes</strong> : à partir du {SUIVI_ERREURS_DEBUT_LABEL}, quand une erreur survient, son
            détail technique (type d&apos;erreur, endroit du code, écran, version, type d&apos;appareil) est envoyé par
            notre serveur à Sentry, qui le garde 30 jours en Allemagne. Sans compte, restaurant, adresse IP ni contenu
            saisi ; les e-mails, numéros et textes cités dans le message sont masqués avant l&apos;envoi. Aucun
            enregistrement d&apos;écran.
          </li>
          <li>
            <strong>E-mails</strong> : envoyés par Gmail (Google), depuis la boîte de la plateforme ALTAIR ou celle que
            le restaurant relie.
          </li>
          <li>
            <strong>Paiement de l&apos;abonnement</strong> : Stripe (Irlande) reçoit le nom, l&apos;e-mail et
            l&apos;adresse de facturation du membre, et recueille lui-même sa carte ou son IBAN. ALTAIR n&apos;en garde
            que le type et les quatre derniers chiffres, pour que le membre reconnaisse son moyen de paiement. Stripe
            garde aussi les données que la loi lui impose.
          </li>
          <li>
            <strong>Facture électronique de l&apos;abonnement</strong>, une fois ce service activé : Pennylane,
            plateforme agréée par l&apos;État, reçoit la facture du membre avec le nom, le SIREN, l&apos;adresse de
            facturation et l&apos;e-mail de sa société, pour la transmettre à sa propre plateforme et à
            l&apos;administration fiscale.
          </li>
          <li>
            <strong>Services reliés par le restaurant</strong>, seulement s&apos;il le fait : Pennylane (lecture, et les
            écritures que le restaurant demande lui-même : facture, catégorie, paiement, selon les droits de son jeton),
            Google (fiche d&apos;établissement), Meta (Instagram, Facebook), et un assistant d&apos;IA si le restaurant
            ajoute sa propre clé.
          </li>
          <li>
            <strong>Cartes de fidélité</strong> : si un client ajoute sa carte à Google Wallet, Google reçoit son
            prénom, le nom du restaurant et son nombre de tampons. Une carte Apple Wallet est un fichier remis au client
            et gardé sur son téléphone ; ALTAIR ne transmet rien d&apos;autre à Apple.
          </li>
          <li>
            Google peut traiter des données aux États-Unis : ce transfert repose sur le cadre de protection des données
            UE-États-Unis (décision d&apos;adéquation de la Commission européenne du 10 juillet 2023) ou sur les clauses
            contractuelles types du prestataire. Il en va de même pour les autres services reliés hors de l&apos;Union
            européenne.
          </li>
        </ul>
      </section>
      <section id="donnees-google">
        <h2>4. Données reçues de Google</h2>
        <p>
          Si le restaurant relie son compte Google (bouton « Relier Google »), ALTAIR demande seulement : son adresse
          e-mail et son nom (openid, email, profile), et la gestion de sa fiche d&apos;établissement Google
          (business.manage).
        </p>
        <ul>
          <li>
            <strong>Ce qu&apos;ALTAIR lit</strong> : les fiches d&apos;établissement du compte, leurs informations (nom,
            adresse, horaires, téléphone, site, description, menu), les avis des clients et leurs réponses, les
            actualités publiées et les statistiques de la fiche.
          </li>
          <li>
            <strong>Ce qu&apos;ALTAIR en fait</strong> : les afficher au restaurant dans son espace Marketing, préparer
            des réponses aux avis, et modifier la fiche, répondre à un avis ou publier une actualité uniquement quand
            une personne du restaurant le valide (ou a activé elle-même la publication automatique).
          </li>
          <li>
            <strong>Ce qu&apos;ALTAIR ne fait jamais</strong> : vendre ou transmettre ces données, s&apos;en servir pour
            de la publicité, les utiliser pour entraîner une intelligence artificielle, ou les laisser lire par une
            personne, sauf accord du restaurant pour l&apos;aider, raison de sécurité ou obligation légale.
          </li>
          <li>
            <strong>Conservation</strong> : les jetons d&apos;accès Google sont chiffrés. En cliquant sur « Déconnecter
            Google », l&apos;accès est retiré chez Google et les données reçues de Google sont supprimées d&apos;ALTAIR.
            Vous pouvez aussi retirer l&apos;accès depuis votre compte Google (myaccount.google.com/permissions).
          </li>
        </ul>
        <p lang="en">
          ALTAIR&apos;s use and transfer to any other app of information received from Google APIs will adhere to the{" "}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            className="text-accent hover:underline"
          >
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements.
        </p>
      </section>
      <section>
        <h2>5. Combien de temps</h2>
        <ul>
          <li>
            Session de connexion : 12 heures dans un navigateur ; dans les applications ALTAIR, 30 jours prolongés à
            l&apos;usage, 90 jours au plus après la connexion. Tentatives de connexion refusées : environ 1 jour.
          </li>
          <li>Factures d&apos;abonnement : 10 ans (Code de commerce, art. L123-22).</li>
          <li>
            Empreintes servant à n&apos;accorder qu&apos;une période gratuite par entreprise (SIREN, e-mail, nom et code
            postal du restaurant, transformés par un calcul à sens unique), avec la référence d&apos;une facture restée
            impayée s&apos;il y en a une : tant que le compte existe, puis 3 ans (intérêt légitime de l&apos;éditeur).
          </li>
          <li>Copies des e-mails envoyés par ALTAIR : 12 mois.</li>
          <li>
            Photos et signatures de pointage : 31 jours. Photos d&apos;étiquettes HACCP : 6 mois (le texte reste).
          </li>
          <li>
            Données du restaurant (dont registres, plannings et relevés d&apos;hygiène) : tant que le compte existe. Le
            restaurant reste tenu de garder ce que la loi lui impose (par exemple le registre du personnel 5 ans après
            le départ du salarié) ; il les télécharge avant de fermer son compte.
          </li>
          <li id="clients">
            Clients d&apos;un restaurant : tant que le restaurant garde la fiche. Il la supprime à votre demande ; la
            CNIL recommande de ne plus envoyer de nouvelles 3 ans après le dernier contact.
          </li>
          <li>
            Compte fermé : données supprimées dans les 30 jours. Le journal des actions (sans les données sensibles,
            masquées) est gardé pour la preuve des modifications.
          </li>
        </ul>
      </section>
      <section>
        <h2>6. Sécurité</h2>
        <p>
          Connexion chiffrée (HTTPS), mots de passe protégés (argon2id), blocage après plusieurs erreurs, données
          sensibles chiffrées, données de chaque restaurant isolées, journal des actions, sauvegardes quotidiennes.
          Aucune certification n&apos;est revendiquée.
        </p>
      </section>
      <section>
        <h2>7. Vos droits</h2>
        <p>
          Accès, correction, suppression, limitation, opposition et portabilité. Salariés et clients d&apos;un
          restaurant : adressez-vous d&apos;abord au restaurant. Sinon :{" "}
          <Value v={EDITOR.email} what="e-mail de contact" />. Réponse sous un mois. Vous pouvez aussi saisir la CNIL
          (cnil.fr).
        </p>
      </section>
    </LegalPage>
  );
}
