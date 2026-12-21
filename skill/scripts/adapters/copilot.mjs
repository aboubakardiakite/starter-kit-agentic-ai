// https://docs.github.com/en/copilot/reference/custom-agents-configuration et /hooks-configuration
import { GARDE } from './hooks.mjs';
import { lireJson } from '../fichiers.mjs';

// Réglages du dépôt lus par Copilot CLI (pas par l'agent cloud) ; disableAllHooks y coupe tous les hooks.
const REGLAGES = ['.github/copilot/settings.json', '.github/copilot/settings.local.json'];
// Copilot CLI lit aussi les réglages de Claude Code du dépôt : un disableAllHooks y coupe peut-être ses hooks, sans que la documentation le garantisse.
const REGLAGES_CLAUDE = ['.claude/settings.json', '.claude/settings.local.json'];

const OUTILS = { lecture: ['read', 'search'], edition: ['read', 'search', 'edit'], complet: ['read', 'search', 'edit', 'execute'] };
const COMMANDE = `node "${GARDE}" copilot`;
export default {
  nom: 'GitHub Copilot',
  chemin: (a) => `.github/agents/${a.nom}.agent.md`,
  rendre: (a) => `---\n# Généré par agentkit : modifier .agentkit/agents/${a.nom}.json\nname: ${a.nom}\ndescription: ${JSON.stringify(a.description)}\ntools: ${JSON.stringify(OUTILS[a.acces])}\n---\n\n${a.instructions.trim()}\n`,
  hooks: {
    chemin: '.github/hooks/agentkit.json',
    entier: true, // fichier propre au kit, jamais fusionné
    activer: 'ouvrir une nouvelle session dans le projet et approuver le dossier',
    // cwd est relatif à la racine du dépôt.
    fusionner: () => ({ version: 1, hooks: { preToolUse: [{ type: 'command', bash: COMMANDE, powershell: COMMANDE, cwd: '.', timeoutSec: 10 }] } }),
    avertir({ depot, racine }) {
      const reglages = REGLAGES.flatMap((f) => {
        try { return lireJson(racine, f, null)?.disableAllHooks === true ? [{ texte: `${f} contient disableAllHooks : les hooks de Copilot CLI sont coupés, le contrôle ne tournera pas (ce réglage ne concerne que Copilot CLI).`, coupe: true }] : []; } catch { return [{ texte: `${f} est illisible : on ne sait pas si les hooks de Copilot CLI sont coupés, non prouvé.`, incertain: true }]; }
      });
      const claude = REGLAGES_CLAUDE.flatMap((f) => {
        try { return lireJson(racine, f, null)?.disableAllHooks === true ? [{ texte: `${f} contient disableAllHooks : Copilot CLI lit aussi ce fichier et ses hooks sont peut-être coupés, non prouvé.`, incertain: true }] : []; } catch { return []; }
      });
      return [...reglages, ...claude, ...(depot ? [{ texte: 'Copilot lit .github/hooks à la racine du dépôt, pas dans ce sous-dossier : il ne sera pas protégé, sauf si le kit est installé à la racine du dépôt.', coupe: true }] : [])];
    },
  },
};
