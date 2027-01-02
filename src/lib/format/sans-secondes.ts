/** « 30/12 à 14:10:32 » se lit « 30/12 à 14:10 ». Une page gardée avant le tour 263 n'a pas de secondes. */
export const sansSecondes = (heure: string) => heure.replace(/(:\d\d):\d\d$/, "$1");
