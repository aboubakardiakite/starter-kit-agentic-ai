// https://docs.github.com/en/copilot/reference/custom-agents-configuration
const OUTILS = { lecture: ['read', 'search'], edition: ['read', 'search', 'edit'], complet: ['read', 'search', 'edit', 'execute'] };
export default {
  nom: 'GitHub Copilot',
  chemin: (a) => `.github/agents/${a.nom}.agent.md`,
  rendre: (a) => `---\n# Généré par agentkit : modifier .agentkit/agents/${a.nom}.json\nname: ${a.nom}\ndescription: ${JSON.stringify(a.description)}\ntools: ${JSON.stringify(OUTILS[a.acces])}\n---\n\n${a.instructions.trim()}\n`,
};
