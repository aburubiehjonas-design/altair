/** Questions fréquentes de la page Aide : réponses courtes, sans étapes (les gestes sont dans les guides). */
export const faqFor = (search: boolean): { q: string; a: string }[] => [
  search
    ? {
        q: "Comment trouver une page rapidement ?",
        a: "Touchez la loupe en haut de l'écran ou appuyez sur Ctrl K (⌘ K sur Mac), puis tapez quelques lettres : « frigo », « commande », « planning ».",
      }
    : {
        q: "Comment trouver une page rapidement ?",
        a: "Ouvrez le menu : il ne montre que les pages de votre rôle. La personne qui gère le restaurant peut vous ouvrir d'autres pages.",
      },
  {
    q: "Que veut dire « Donnée manquante » ?",
    a: "ALTAIR n'invente jamais un chiffre : quand une information n'a pas encore été reçue ou saisie, elle est marquée « Donnée manquante » au lieu d'afficher 0. Une liste vide indique « Rien pour l'instant ».",
  },
  {
    q: "Je ne vois pas une page dont on me parle.",
    a: "Deux raisons possibles : votre rôle ne l'ouvre pas, ou le module est masqué pour ce restaurant. Demandez à la personne qui gère le restaurant.",
  },
  {
    q: "Les chiffres d'ALTAIR sont-ils ceux de ma comptabilité ?",
    a: "Non. ALTAIR estime vos chiffres pour décider au quotidien. La comptabilité officielle reste dans Pennylane, et vos bulletins de paie sont faits par votre cabinet.",
  },
  {
    q: "Comment relier une tablette ou un téléphone ?",
    a: "Installez l'application depuis l'App Store ou Google Play, puis suivez la page Les applications : la tablette HACCP, la pointeuse et la commande se relient avec un code, le planning et le marketing avec votre compte.",
  },
  {
    q: "Et si je n'ai plus de réseau ?",
    a: "Restez sur la page : ce que vous avez tapé est gardé. En HACCP, à la réception et à l'inventaire, tout part seul au retour du réseau. Ailleurs, réessayez.",
  },
  {
    q: "J'ai oublié mon mot de passe.",
    a: "Sur la page de connexion, touchez « Mot de passe oublié » : un lien de nouveau mot de passe arrive par e-mail.",
  },
];
