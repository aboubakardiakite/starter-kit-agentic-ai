// https://code.claude.com/docs/en/sub-agents, /hooks et /permissions
import { niveauPour, cheminsBloques } from '../politique.mjs';
import { lireJson } from '../fichiers.mjs';
import { GARDE, chaineJs, fusionnerHooks, lancerParNode, poserCle, trouverDansLeDepot, verifierListe, verifierObjet } from './hooks.mjs';

const OUTILS = { lecture: 'Read, Grep, Glob', edition: 'Read, Grep, Glob, Edit, Write', complet: 'Read, Grep, Glob, Edit, Write, Bash' };
const CHEMIN = '.claude/settings.json';
const LOCAL = '.claude/settings.local.json';
const LISTES = ['deny', 'ask'];
const LISTE_DU_NIVEAU = { bloquer: 'deny', demander: 'ask' };
// Copilot lit aussi ce fichier, sans CLAUDE_PROJECT_DIR : avec la variable, ce dossier seul ; sinon la racine du dépôt et le chemin enregistré, comme Codex.
const trouver = (depot) => `let f;const e=process.env.CLAUDE_PROJECT_DIR;if(e){f=p.join(p.resolve(e),${chaineJs(GARDE)})}else{${trouverDansLeDepot(depot)}}`;
const groupe = (depot) => ({
  matcher: '^(Bash|PowerShell|Read|Write|Edit|NotebookEdit|Grep|Glob|mcp__.*)$',
  hooks: [{ type: 'command', command: lancerParNode('claude', trouver(depot)), timeout: 10, onFailure: 'block' }],
});

// Motifs au format gitignore : un nom seul vaut à toute profondeur, « ! » exclut des règles qui le précèdent.
const motifsSecrets = (ignores) => ['.env', '.env.*', ...['example', 'sample', 'template', 'dist'].map((m) => `!.env*${m}`), ...ignores.map((s) => `!/${s.replace(/^\.?\//, '')}`)];
const surFichiers = (motifs) => ['Read', 'Edit'].flatMap((outil) => motifs.map((m) => `${outil}(${m})`));

// Règles de permission qui doublent le contrôle, selon les niveaux actifs.
function reglesNatives(politique) {
  const regles = { deny: [], ask: [] };
  const ajouter = (famille, ...liste) => regles[LISTE_DU_NIVEAU[niveauPour(politique, 'claude', famille)]]?.push(...liste);
  ajouter('secrets', ...surFichiers(motifsSecrets(politique.secretsIgnores)));
  ajouter('push-force', 'Bash(git push --force *)');
  ajouter('push', 'Bash(git push *)');
  for (const m of cheminsBloques(politique)) regles.deny.push(...surFichiers([`./${m.replace(/^\.\//, '')}`]));
  return regles;
}

// posees : règles ajoutées par le kit la dernière fois ; les autres sont à l'utilisateur, même identiques aux nôtres.
function repartir(existant, { politique, posees }, liste) {
  const actuelles = verifierListe(existant?.permissions?.[liste], CHEMIN, `permissions.${liste}`);
  const siennes = actuelles.filter((r) => !posees?.[liste]?.includes(r));
  const voulues = politique ? reglesNatives(politique)[liste] : [];
  return { actuelles, siennes, ajoutees: [...new Set(voulues)].filter((r) => !siennes.includes(r)) };
}

export default {
  nom: 'Claude Code',
  chemin: (a) => `.claude/agents/${a.nom}.md`,
  rendre: (a) => `---\n# Généré par agentkit : modifier .agentkit/agents/${a.nom}.json\nname: ${a.nom}\ndescription: ${JSON.stringify(a.description)}\ntools: ${OUTILS[a.acces]}\n---\n\n${a.instructions.trim()}\n`,
  hooks: {
    chemin: CHEMIN,
    activer: 'ouvrir une nouvelle session dans le projet et approuver le dossier',
    fusionner(existant, contexte = {}) {
      const json = fusionnerHooks(existant, CHEMIN, contexte.actif === false ? null : groupe(contexte.depot ?? null));
      const avant = verifierObjet(json.permissions, CHEMIN, 'permissions');
      let permissions = avant;
      for (const liste of LISTES) {
        const { actuelles, siennes, ajoutees } = repartir(json, contexte, liste);
        // Les nôtres d'abord : nos exclusions « ! » ne doivent pas lever une règle de l'utilisateur.
        const regles = [...ajoutees, ...siennes];
        if (JSON.stringify(regles) !== JSON.stringify(actuelles)) permissions = poserCle(permissions, liste, regles);
      }
      return permissions === avant ? json : poserCle(json, 'permissions', permissions);
    },
    // Règles du kit présentes dans le fichier avant et après la fusion : le manifeste les retient, pour ne retirer que celles-là.
    posees(existant, contexte) {
      const parListe = (choisir) => Object.fromEntries(LISTES.map((l) => [l, choisir(repartir(existant, contexte, l))]));
      return { avant: parListe(({ actuelles, siennes }) => actuelles.filter((x) => !siennes.includes(x))), apres: parListe(({ ajoutees }) => ajoutees) };
    },
    // Le fichier personnel peut aussi couper les hooks : un fichier illisible est ignoré ici, Claude Code le signalera lui-même.
    avertir({ existant, racine }) {
      const local = (() => { try { return lireJson(racine, LOCAL, null); } catch { return null; } })();
      return [[CHEMIN, existant], [LOCAL, local]].filter(([, j]) => j?.disableAllHooks === true)
        .map(([f]) => ({ texte: `${f} contient disableAllHooks : les hooks sont coupés, le contrôle ne tournera pas.`, coupe: true }));
    },
  },
};
