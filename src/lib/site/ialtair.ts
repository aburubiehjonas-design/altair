import { frDeep } from "./typo";

/**
 * Page « IA.LTAIR » du site (v0.1105). Chaque question a été posée dans l'application sur les données de démonstration et
 * a reçu sa réponse ; un test vérifie qu'elle est toujours comprise.
 */
export const IALTAIR_THEMES: { title: string; questions: string[]; note?: string }[] = frDeep([
  {
    title: "Vos ventes",
    questions: ["Combien ai-je vendu hier ?", "Combien de couverts pour faire 5 000 € ?", "Ma meilleure journée"],
  },
  {
    title: "Votre argent",
    questions: [
      "Quel est mon bénéfice du mois dernier ?",
      "Mon loyer représente combien du CA ?",
      "Si j'augmente mes prix de 5 % ?",
    ],
  },
  {
    title: "Votre équipe",
    questions: ["Qui travaille demain ?", "Est-on assez samedi ?", "Qui peut remplacer Camille demain ?"],
  },
  {
    title: "Vos achats",
    questions: [
      "Quel fournisseur a augmenté ses prix ?",
      "Combien j'ai dépensé chez mes fournisseurs ce mois-ci ?",
      "Quelle est la valeur de mon stock ?",
    ],
  },
  {
    title: "Votre hygiène",
    questions: [
      "Température de la chambre froide ?",
      "Quand a été nettoyée la hotte ?",
      "Que reste-t-il à faire en HACCP aujourd'hui ?",
    ],
  },
  {
    title: "Ce qui vous échappe",
    questions: [
      "Quels documents expirent bientôt ?",
      "Y a-t-il des anomalies dans mes chiffres ?",
      "Quelle est ma note Google ?",
    ],
  },
  {
    title: "Les règles du métier",
    questions: [
      "Est-ce que les pauses sont payées ?",
      "Combien d'heures au maximum par jour ?",
      "Combien de temps garder les bulletins de paie ?",
    ],
  },
  {
    title: "Les calculs du jour",
    questions: [
      "Combien de portions avec 5 kg à 180 g ?",
      "Combien de bouteilles pour 40 personnes à deux verres ?",
      "Une bouteille achetée 8 €, je la vends combien ?",
    ],
  },
  {
    title: "Les imprévus",
    questions: [
      "Un salarié s'est blessé, je fais quoi ?",
      "Un client ne paie pas l'addition",
      "Mon frigo est en panne, je fais quoi ?",
    ],
  },
  {
    title: "Avant de décider",
    questions: [
      "Fermer une semaine en août me coûterait combien ?",
      "Combien va me coûter un nouveau serveur à 35 heures ?",
      "Je veux gagner 5 000 € par mois",
    ],
  },
  {
    title: "Un doute en cuisine",
    questions: [
      "Le poulet est rosé, je peux le servir ?",
      "La chambre froide est montée à 12 cette nuit",
      "Une cliente enceinte peut manger quoi ?",
    ],
  },
  {
    title: "Les urgences",
    questions: [
      "Ça sent le gaz, je fais quoi ?",
      "Un client s'étouffe, je fais quoi ?",
      "Un client fait une allergie, je fais quoi ?",
    ],
    note: "Quelqu'un est en danger ? Appelez d'abord le 15, le 18 ou le 112. IA.LTAIR rappelle ensuite les gestes et leur source.",
  },
]);

/** Les trois mentions qu'affiche vraiment une réponse chiffrée (src/app/(app)/ialtair/reponse.tsx). */
export const IALTAIR_CERTITUDES: { label: string; text: string }[] = frDeep([
  { label: "Données complètes", text: "Tout ce qu'il faut est là. Vous pouvez vous appuyer sur la réponse." },
  { label: "Données partielles", text: "ALTAIR répond, et écrit sous la réponse ce qui manque pour être sûr." },
  { label: "Donnée manquante", text: "ALTAIR ne devine pas. Il vous dit quoi saisir ou quel compte relier." },
]);

export const IALTAIR_LIMITES: { title: string; text: string }[] = frDeep([
  {
    title: "Rien ne sort d'ALTAIR",
    text: "Des règles et des calculs, écrits par nous. Vos chiffres ne partent vers aucun service d'intelligence artificielle.",
  },
  {
    title: "Rien ne change tout seul",
    text: "IA.LTAIR lit et calcule. Il ne modifie, n'envoie et ne paie jamais rien : il vous ouvre la bonne page.",
  },
  {
    title: "Chacun voit ce qu'il a le droit de voir",
    text: "Un cuisinier qui n'a pas accès aux finances n'obtient pas le bénéfice en posant la question.",
  },
]);
