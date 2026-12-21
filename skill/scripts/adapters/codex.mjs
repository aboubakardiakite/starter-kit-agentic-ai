// https://learn.chatgpt.com/docs/agent-configuration/subagents
import { aDemander } from '../politique.mjs';
import { GARDE, chaineJs, fusionnerHooks, lancerParNode } from './hooks.mjs';

// Codex n'a pas de liste d'outils par agent : l'accès est une consigne, la vraie limite est le sandbox de la session.
const CONSIGNE = {
  lecture: 'Ne modifie aucun fichier et ne lance aucune commande qui change le projet.',
  edition: 'Tu peux modifier des fichiers. Ne lance pas de commande qui change le projet.',
  complet: '',
};
// Les échappements JSON sont valides dans une chaîne TOML, sauf DEL qu'il faut échapper en plus.
const chaine = (s) => JSON.stringify(s).replace(/\x7f/g, '\\u007F');
const bloc = (s) => (/'''|[\x00-\x08\x0b-\x1f\x7f]/.test(s) || s.endsWith("'") ? chaine(s) : `'''\n${s}\n'''`);

const CHEMIN = '.codex/hooks.json';
// Codex lance le hook depuis le dossier de la session et ne refuse que sur le code 2 ou un JSON « deny ».
function commandes(depot) {
  const rel = `${depot ?? ''}${GARDE}`;
  const posix = depot === null ? rel : `$(git rev-parse --show-toplevel)/${rel.replace(/["$`\\]/g, '\\$&')}`;
  const base = depot === null ? "'.'" : "require('child_process').execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim()";
  return { command: `node "${posix}" codex || exit 2`, commandWindows: lancerParNode('codex', `const f=p.resolve(${base},${chaineJs(rel)});`, REFUS_WINDOWS) };
}
// PowerShell peut changer le code 2 en 1, que Codex laisse passer : tout échec, celui du contrôle compris, devient un « deny » avec le code 0.
const REFUS_WINDOWS = `process.on('exit',function(c){if(c){require('fs').writeSync(1,JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:${chaineJs('Garde-fous : contrôle impossible, action refusée par prudence.')}}}));process.exitCode=0}});`;

export default {
  nom: 'Codex',
  chemin: (a) => `.codex/agents/${a.nom}.toml`,
  rendre: (a) => `# Généré par agentkit : modifier .agentkit/agents/${a.nom}.json\nname = ${chaine(a.nom)}\ndescription = ${chaine(a.description)}\ndeveloper_instructions = ${bloc([CONSIGNE[a.acces], a.instructions.trim()].filter(Boolean).join('\n\n'))}\n`,
  hooks: {
    chemin: CHEMIN,
    activer: 'approuver le projet, puis taper /hooks, relire le hook et l’approuver (à refaire si le hook change)',
    // Sans matcher : tous les outils passent par le contrôle.
    fusionner: (existant, { actif = true, depot = '' } = {}) => fusionnerHooks(existant, CHEMIN, actif ? { hooks: [{ type: 'command', ...commandes(depot), timeout: 10 }] } : null),
    avertir({ depot, politique }) {
      const demandes = aDemander(politique, 'codex');
      return [
        ...(demandes.length ? [{ texte: `Codex ne sait pas demander : ces actions y seront bloquées (${demandes.join(' ; ')}). Pour en faire une, « appliquer » compris, la lancer soi-même dans un terminal.` }] : []),
        ...(depot === null ? [{ texte: 'Codex : ce projet n’est pas un dépôt Git, le contrôle ne marche que si Codex est ouvert à la racine du projet. Après la création d’un dépôt, relancer brouillon.', condition: 'à condition d’être ouvert à la racine du projet' }] : []),
      ];
    },
  },
};
