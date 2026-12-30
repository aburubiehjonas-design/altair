import { Suspense, type ReactNode } from "react";

/** Une réponse plus rapide que cela s'affiche avec la page, sans écran d'attente. */
const GRACE_MS = 200;

/**
 * Partie d'une page lue en direct chez un service extérieur (Pennylane, Google, Facebook, Instagram). Un service muet
 * bloquait toute la page 20 à 40 secondes (C10-186) : passé un court instant, le reste s'affiche et cette partie arrive
 * ensuite. L'instant de grâce compte : React garde un écran d'attente au moins 300 ms, et une réponse déjà en mémoire
 * s'affichait trois fois plus tard. `partie` appelle donc la fonction (`() => Chiffres({ … })`), pas `<Chiffres />`.
 * `cle` : ce qui change la lecture (restaurant, période), pour ne jamais laisser à l'écran les chiffres d'un autre choix.
 */
export async function LuDehors({
  chez,
  cle,
  partie,
  attente,
}: {
  chez: string;
  cle?: string;
  partie: () => Promise<ReactNode>;
  attente?: ReactNode;
}) {
  const lecture = partie();
  const vite = await siRapide(lecture);
  if (vite) return vite.contenu;
  return (
    <Suspense
      key={cle}
      fallback={
        attente ?? (
          <p role="status" className="py-2 text-sm text-muted" data-lu-dehors>
            Lecture chez {chez}…
          </p>
        )
      }
    >
      <Arrivee lecture={lecture} />
    </Suspense>
  );
}

/** Le contenu s'il arrive pendant l'instant de grâce, sinon null. Un échec remonte. */
async function siRapide(lecture: Promise<ReactNode>) {
  let minuteur: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      lecture.then((contenu) => ({ contenu })),
      new Promise<null>((ok) => {
        minuteur = setTimeout(() => ok(null), GRACE_MS);
      }),
    ]);
  } finally {
    clearTimeout(minuteur);
  }
}

const Arrivee = async ({ lecture }: { lecture: Promise<ReactNode> }) => lecture;
