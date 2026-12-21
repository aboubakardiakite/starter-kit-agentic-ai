// Ajouter une IA : créer un fichier { nom, chemin(agent), rendre(agent), hooks } et l'enregistrer ici.
// hooks : chemin ; activer : ce que l'utilisateur doit approuver ; fusionner(jsonExistant | null, { actif, politique, posees, depot }) → json ;
//   avertir({ existant, politique, depot }) → textes ; entier : vrai si le fichier est propre au kit ; posees(jsonExistant | null, …) → { avant, apres } : règles du kit dans le fichier, à retenir.
import claude from './claude.mjs';
import copilot from './copilot.mjs';
import codex from './codex.mjs';
export default { claude, copilot, codex };
