// https://learn.chatgpt.com/docs/agent-configuration/subagents
// Codex n'a pas de liste d'outils par agent : l'accès est une consigne, la vraie limite est le sandbox de la session.
const CONSIGNE = {
  lecture: 'Ne modifie aucun fichier et ne lance aucune commande qui change le projet.',
  edition: 'Tu peux modifier des fichiers. Ne lance pas de commande qui change le projet.',
  complet: '',
};
// Les échappements JSON sont valides dans une chaîne TOML, sauf DEL qu'il faut échapper en plus.
const chaine = (s) => JSON.stringify(s).replace(/\x7f/g, '\\u007F');
const bloc = (s) => (/'''|[\x00-\x08\x0b-\x1f\x7f]/.test(s) || s.endsWith("'") ? chaine(s) : `'''\n${s}\n'''`);
export default {
  nom: 'Codex',
  chemin: (a) => `.codex/agents/${a.nom}.toml`,
  rendre: (a) => `# Généré par agentkit : modifier .agentkit/agents/${a.nom}.json\nname = ${chaine(a.nom)}\ndescription = ${chaine(a.description)}\ndeveloper_instructions = ${bloc([CONSIGNE[a.acces], a.instructions.trim()].filter(Boolean).join('\n\n'))}\n`,
};
