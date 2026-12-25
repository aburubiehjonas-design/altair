"use client";

import { useEffect, useState } from "react";

/** Une première page est déjà à l'écran : les suivantes peuvent apparaître en fondu. */
let dejaOuvert = false;

/**
 * Transition entre les écrans : le contenu apparaît en fondu (désactivé si « réduire les animations »).
 * Jamais à l'ouverture du site : partir de l'invisible y retardait l'affichage de toutes les pages (C15-019).
 */
export default function AppTemplate({ children }: { children: React.ReactNode }) {
  const [fondu] = useState(dejaOuvert);
  useEffect(() => {
    dejaOuvert = true;
  }, []);
  return <div className={fondu ? "page-enter" : undefined}>{children}</div>;
}
