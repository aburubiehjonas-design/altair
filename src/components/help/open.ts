/** Demande d'ouverture du volet d'aide, envoyée par `HelpTrigger`. */
export const HELP_OPEN = "altair:aide";

export const helpHref = (path: string) => (path === "/aide" ? path : `/aide?${new URLSearchParams({ depuis: path })}`);

export const MY_HELP = "/mon-planning/aide";
/** Page de Mon espace d'où vient le salarié, ou null : jamais une autre adresse, ni l'aide elle-même. */
export const mySpacePage = (path: string) =>
  /^\/mon-planning(\/[\w-]+)*$/.test(path) && path !== MY_HELP ? path : null;
export const myHelpHref = (path: string) =>
  mySpacePage(path) ? `${MY_HELP}?${new URLSearchParams({ depuis: path })}` : MY_HELP;
