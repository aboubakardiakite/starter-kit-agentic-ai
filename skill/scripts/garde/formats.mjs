// Traduit l'entrée d'un hook en actions à juger, et la décision en réponse, au format de chaque IA.
// Une entrée qui ne peut pas être comprise lève une erreur : l'appelant refuse alors l'action.
import { visible } from './affichage.mjs';

const parmi = (noms) => { const s = new Set(noms.split(' ')); return (nom) => s.has(nom); };

const LIT = parmi('Read Grep Glob view grep rg glob');
const FILTRE = parmi('Grep grep rg'); // leur option glob choisit des fichiers dont le contenu est lu
const CHEMIN_REQUIS = parmi('Read Write Edit NotebookEdit view create edit str_replace_editor');
const COMMANDE = parmi('Bash PowerShell Monitor bash powershell');
// Copilot ne préfixe pas ses outils MCP : tout nom absent de sa documentation et de docs/essais.md est jugé comme un outil MCP.
const NATIF_COPILOT = parmi('bash powershell view create edit str_replace_editor apply_patch grep rg glob ask_user run_program task update_todo web_fetch web_search '
  + 'list_bash read_bash stop_bash list_agents read_agent write_agent skill sql session_store_sql fetch_copilot_cli_documentation lexical_code_search semantic_code_search '
  + 'image_generation run_dynamic_workflow dynamic_workflows_manage');

const FILTRES_MAX = 200;

const estObjet = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);
function texte(valeur, quoi) {
  if (typeof valeur !== 'string' || !valeur.trim()) throw new Error(`${quoi} absent ou illisible`);
  return valeur;
}

// Copilot peut envoyer les arguments en texte JSON, ou le patch seul. Au hook de Claude, il présente apply_patch sous le nom Edit.
const PATCH = parmi('apply_patch Edit');
const texteDuPatch = (args) => args.command ?? args.input ?? args.patch;
function lireArguments(nom, args) {
  if (PATCH(nom) && typeof args === 'string' && !args.trimStart().startsWith('{')) return { command: args };
  const objet = typeof args === 'string' ? JSON.parse(args) : args ?? {};
  if (!estObjet(objet)) throw new Error('Arguments illisibles');
  return objet;
}

// Les lignes ajoutées commencent par « + ». Une ligne de contexte qui ressemble à un en-tête est comptée, par prudence.
function lirePatch(patch) {
  const lignes = texte(patch, 'Patch').split(/\r?\n/);
  if (!['*** Begin Patch', '*** End Patch'].every((l) => lignes.some((x) => x.trim() === l))) throw new Error('Patch incomplet');
  const actions = []; let modifie = null;
  for (const ligne of lignes) {
    const [, verbe, chemin] = /^\s*\*\*\* (Add File|Update File|Delete File|Move to):\s*(.*?)\s*$/.exec(ligne) ?? [];
    if (!verbe) {
      if (ligne.startsWith('***') && !/^\*\*\* (Begin Patch|End Patch|End of File)\s*$/.test(ligne)) throw new Error('Patch illisible');
      continue;
    }
    texte(chemin, 'Chemin');
    if (verbe === 'Move to') {
      if (modifie === null) throw new Error('Patch illisible');
      actions.push({ type: 'supprimer', chemin: modifie });
    }
    actions.push({ type: verbe === 'Delete File' ? 'supprimer' : 'ecrire', chemin });
    modifie = verbe === 'Update File' ? chemin : null;
  }
  if (!actions.length) throw new Error('Patch vide');
  return actions;
}

// « *.{js,env} » → « *.js », « *.env ». Les exclusions (« ! ») ne font rien lire de plus.
function lireFiltres(glob) {
  let motifs = [texte(glob, 'Filtre')];
  while (motifs.some((m) => /\{[^{}]*\}/.test(m))) {
    motifs = motifs.flatMap((m) => { const a = /\{([^{}]*)\}/.exec(m); return a ? a[1].split(',').map((x) => m.slice(0, a.index) + x + m.slice(a.index + a[0].length)) : [m]; });
    if (motifs.length > FILTRES_MAX) throw new Error('Filtre trop large');
  }
  return [...new Set(motifs.flatMap((m) => m.split(/[\s,{}]+/)))].filter((m) => m && !m.startsWith('!'));
}

const cheminsCites = (args) => [args.file_path, args.notebook_path, args.path, args.paths].flat().filter((c) => c !== undefined && c !== null && c !== '');

function lireFichiers(nom, args) {
  const chemins = cheminsCites(args);
  if (!chemins.length && CHEMIN_REQUIS(nom)) throw new Error('Chemin absent');
  const type = LIT(nom) || (nom === 'str_replace_editor' && args.command === 'view') ? 'lire' : 'ecrire'; // outil inconnu : le plus prudent
  const actions = chemins.map((c) => ({ type, chemin: texte(c, 'Chemin') }));
  if (FILTRE(nom) && args.glob) {
    for (const chemin of chemins.length ? chemins : ['.']) for (const filtre of lireFiltres(args.glob)) actions.push({ type: 'lire', chemin, filtre });
  }
  return actions;
}

function traduire(ia, nom, args) {
  if (ia === 'copilot' ? !NATIF_COPILOT(nom) : nom.startsWith('mcp__')) return [{ type: 'mcp', outil: nom }];
  if (nom === 'apply_patch' || (nom === 'Edit' && !cheminsCites(args).length)) return lirePatch(texteDuPatch(args));
  if (nom === 'Monitor' && args.command === undefined) return []; // il suit alors une adresse, sans rien lancer
  if (COMMANDE(nom)) return [{ type: 'commande', texte: texte(args.command, 'Commande') }];
  const actions = lireFichiers(nom, args);
  if (args.command !== undefined && nom !== 'str_replace_editor') actions.push({ type: 'commande', texte: texte(args.command, 'Commande') });
  return actions;
}

/**
 * @param {'claude' | 'copilot' | 'codex'} ia
 * @param {object} entree JSON reçu par le hook
 * @returns {object[]} actions pour `decider` ; vide si l'outil ne touche ni fichier, ni commande, ni MCP
 */
export function lireAction(ia, entree) {
  if (!estObjet(entree)) throw new Error('Entrée illisible');
  const [nomRecu, argsRecus] = ia === 'copilot' ? [entree.toolName, entree.toolArgs] : [entree.tool_name, entree.tool_input];
  const nom = texte(nomRecu, 'Nom de l’outil');
  const cwd = entree.cwd === undefined ? undefined : texte(entree.cwd, 'Dossier courant');
  return traduire(ia, nom, lireArguments(nom, argsRecus)).map((a) => ({ ...a, ...(a.chemin !== undefined && { litteral: true }), cwd }));
}

function consigne(ia, { niveau, famille }) {
  if (niveau === 'bloquer') return 'Action bloquée par les garde-fous du projet : ne la contourne pas, demande à l’utilisateur comment continuer.';
  if (ia !== 'codex') return 'Accepte seulement si tu veux vraiment cette action.';
  if (famille === 'mcp') return 'Codex ne peut pas demander de confirmation : l’utilisateur peut changer le niveau de cet outil pour cette IA dans .agentkit/config.json.';
  return 'Codex ne peut pas demander de confirmation : si tu veux cette action, lance-la toi-même dans ton terminal.';
}

const REPONSES = { demander: 'ask', bloquer: 'deny' };

/**
 * @param {'claude' | 'copilot' | 'codex'} ia
 * @param {{ niveau: string, famille: string | null, raison: string }} decision
 * @returns {{ sortie: string, code: number }}
 */
export function repondre(ia, decision) {
  if (decision.niveau === 'autoriser') return { sortie: '', code: 0 };
  if (!Object.hasOwn(REPONSES, decision.niveau)) throw new Error('Niveau inconnu');
  const reponse = {
    permissionDecision: ia === 'codex' ? 'deny' : REPONSES[decision.niveau], // Codex laisse passer « ask »
    permissionDecisionReason: visible(`${decision.raison} ${consigne(ia, decision)}`),
  };
  return { sortie: JSON.stringify(ia === 'copilot' ? reponse : { hookSpecificOutput: { hookEventName: 'PreToolUse', ...reponse } }), code: 0 };
}
