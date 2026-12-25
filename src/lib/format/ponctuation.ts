/** Espace insécable avant « » ? ! : ; » et après « : le signe ne passe jamais seul à la ligne sur un petit écran. */
export const ponctuation = (s: string) => s.replace(/« /g, "«\u00a0").replace(/ (?=[»?!:;])/g, "\u00a0");
