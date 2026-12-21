// https://docs.github.com/en/copilot/reference/custom-agents-configuration et /hooks-configuration
import { GARDE } from './hooks.mjs';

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
    avertir: ({ depot }) => (depot ? [{ texte: 'Copilot lit .github/hooks à la racine du dépôt, pas dans ce sous-dossier : il ne sera pas protégé, sauf si le kit est installé à la racine du dépôt.', coupe: true }] : []),
  },
};
