// Durée des tests. Le temps d'horloge dépend de ce que la machine fait à côté : dans le processus, seul le temps de calcul compte.
// chrono() rend une fonction qui donne les millisecondes de calcul depuis l'appel.
export function chrono() {
  const debut = process.cpuUsage();
  return () => { const { user, system } = process.cpuUsage(debut); return Math.round((user + system) / 1000); };
}
// Pour un processus enfant, le code et la réponse prouvent que le contrôle s'est arrêté seul. Cette limite évite seulement un test sans fin.
export const SECOURS_MS = 30_000;
