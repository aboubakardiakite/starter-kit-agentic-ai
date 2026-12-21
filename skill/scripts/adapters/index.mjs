// Ajouter une IA : créer un fichier { nom, chemin(agent), rendre(agent), hooks } et l'enregistrer ici.
// hooks : chemin ; activer : ce que l'utilisateur doit approuver ; fusionner(jsonExistant | null, { actif, politique, posees, depot }) → json ;
//   avertir({ politique, depot, racine }) → [{ texte, coupe?, incertain?, condition?, reserve? }] (coupe : l'IA n'est pas protégée ; incertain : on ne peut pas le prouver ; condition : elle ne l'est que sous cette condition ; reserve : la conclusion de verifier doit le dire) ; entier : vrai si le fichier est propre au kit ; posees(jsonExistant | null, …) → { avant, apres } : règles du kit dans le fichier, à retenir.
import claude from './claude.mjs';
import copilot from './copilot.mjs';
import codex from './codex.mjs';
import { POLITIQUE, estControle } from './hooks.mjs';
const adapters = { claude, copilot, codex };
export default adapters;
// Fichier du contrôle : copie du kit, politique ou fichier de hooks.
export const estGarde = (rel) => estControle(rel) || rel === POLITIQUE || Object.values(adapters).some((a) => a.hooks.chemin === rel);
