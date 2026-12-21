// https://code.claude.com/docs/en/sub-agents
const OUTILS = { lecture: 'Read, Grep, Glob', edition: 'Read, Grep, Glob, Edit, Write', complet: 'Read, Grep, Glob, Edit, Write, Bash' };
export default {
  nom: 'Claude Code',
  chemin: (a) => `.claude/agents/${a.nom}.md`,
  rendre: (a) => `---\n# Généré par agentkit : modifier .agentkit/agents/${a.nom}.json\nname: ${a.nom}\ndescription: ${JSON.stringify(a.description)}\ntools: ${OUTILS[a.acces]}\n---\n\n${a.instructions.trim()}\n`,
};
