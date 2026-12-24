/** Demande d'ouverture du volet d'aide, envoyée par `HelpTrigger`. */
export const HELP_OPEN = "altair:aide";

export const helpHref = (path: string) => (path === "/aide" ? path : `/aide?${new URLSearchParams({ depuis: path })}`);
