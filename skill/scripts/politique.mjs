// Politique de garde-fous : proposition, migration, contrôle et résumé de la configuration. Aucun accès disque.
import { correspond } from './garde/motifs.mjs';
import { FAMILLES } from './garde/regles.mjs';
import { decouper } from './garde/commandes.mjs';
import { Erreur } from './erreur.mjs';

export { correspond };
export const NIVEAUX = ['bloquer', 'demander', 'autoriser'];

const VIDE = () => ({ familles: {}, chemins: [], commandes: [], mcpLecture: [], parOutil: {} });
const estObjet = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);

// Toutes les familles, au niveau par défaut : un projet peut toucher une base sans que le scan en voie l'indice (changelogs Liquibase en YAML ou XML).
export function proposer() {
  return { ...VIDE(), familles: Object.fromEntries(FAMILLES.map((f) => [f.id, f.defaut])) };
}

// Un motif est comparé à un chemin relatif à la racine, écrit avec des « / » : les autres formes ne correspondraient à rien.
const motifPossible = (motif) => motif === motif.trim() && !/^(!|~(\/|$)|[a-z]:)|\\/i.test(motif) && motif.replace(/^\.\//, '').replace(/\/$/, '').split('/').every((s) => !['', '.', '..'].includes(s));

const sansEffet = (motif) => `le motif « ${motif} » ne correspondrait jamais. L'écrire depuis la racine du projet, avec des « / », sans « / » ni « ! » au début, « .. » ou espace autour, ex. : db/migrations`;
const refuser = (champ, m) => { throw new Erreur(`.agentkit/config.json, ${champ} : ${m}`); };

const LISTE_DE_REGLES = `liste de { motif, niveau } attendue, niveau parmi ${NIVEAUX.join(', ')}`;

const VERSION = 2;
// Configuration version 1 ou 2 → version 2, sans modifier l'original. Relancer la migration ne change rien.
// Le champ `interdits` de la version 1 est contrôlé ici : après la conversion, un message nommerait un champ que son fichier ne contient pas.
export function migrer(config) {
  const { interdits = [], ...reste } = config;
  if (reste.version > VERSION) refuser('version', `version ${reste.version}, plus récente que ce kit (${VERSION}). Mettre le kit à jour avec l'installateur, puis relancer`);
  if (!(reste.version >= VERSION)) {
    if (!Array.isArray(interdits) || interdits.some((x) => typeof x !== 'string' || !x.trim())) refuser('interdits', 'liste de chemins attendue');
    const impossible = interdits.find((m) => !motifPossible(m));
    if (impossible !== undefined) refuser('interdits', sansEffet(impossible));
  }
  if (reste.gardeFous !== undefined && !estObjet(reste.gardeFous)) refuser('gardeFous', 'objet attendu');
  const { chemins: recus = [] } = reste.gardeFous ?? {};
  if (!Array.isArray(recus)) refuser('gardeFous.chemins', LISTE_DE_REGLES);
  const chemins = [...recus];
  if (!reste.version || reste.version < 2) for (const motif of interdits) if (!chemins.some((c) => c?.motif === motif)) chemins.push({ motif, niveau: 'bloquer' });
  return { ...reste, version: VERSION, secretsIgnores: reste.secretsIgnores ?? [], gardeFous: { ...VIDE(), ...reste.gardeFous, chemins } };
}

// Une règle de commande est comparée à chaque programme lancé, sans guillemets, sudo, variable ni redirection.
// Rend les formes à écrire à la place d'un motif qui ne correspondrait donc jamais, ou null s'il convient.
function formesPossibles(motif) {
  const texte = motif.trim().toLowerCase();
  const formes = decouper(motif.trim()).appels.flatMap(({ mots, programme }) => [mots, [programme, ...mots.slice(1)]].map((m) => m.join(' ')));
  return formes.some((f) => f.toLowerCase() === texte) ? null : [...new Set(formes.filter((_, i) => i % 2))];
}

// Une faute de frappe rendrait un garde-fou inactif sans le dire : elle arrête tout.
export function controlerPolitique({ gardeFous: g, secretsIgnores }) {
  const ko = refuser;
  const familles = (objet, champ) => {
    if (!estObjet(objet)) ko(champ, 'objet attendu');
    for (const [id, niveau] of Object.entries(objet)) {
      if (!FAMILLES.some((f) => f.id === id)) ko(champ, `famille inconnue « ${id} ». Disponibles : ${FAMILLES.map((f) => f.id).join(', ')}`);
      if (!NIVEAUX.includes(niveau)) ko(`${champ}.${id}`, `niveau attendu parmi ${NIVEAUX.join(', ')}`);
    }
  };
  const textes = (liste, champ) => { if (!Array.isArray(liste) || liste.some((x) => typeof x !== 'string' || !x.trim())) ko(champ, 'liste de textes attendue'); };
  for (const cle of Object.keys(g)) if (!Object.hasOwn(VIDE(), cle)) ko('gardeFous', `champ inconnu « ${cle} ». Disponibles : ${Object.keys(VIDE()).join(', ')}`);
  familles(g.familles, 'gardeFous.familles');
  for (const champ of ['chemins', 'commandes']) {
    if (!Array.isArray(g[champ]) || g[champ].some((r) => typeof r?.motif !== 'string' || !r.motif.trim() || !NIVEAUX.includes(r.niveau))) ko(`gardeFous.${champ}`, LISTE_DE_REGLES);
  }
  const impossible = g.chemins.find((c) => !motifPossible(c.motif));
  if (impossible) ko('gardeFous.chemins', sansEffet(impossible.motif));
  for (const { motif } of g.commandes) {
    const formes = formesPossibles(motif);
    if (formes) ko('gardeFous.commandes', `le motif « ${motif} » ne correspondrait jamais : chaque programme est jugé seul, sans guillemets, « sudo », variable ni redirection. ${formes.length ? `Écrire à la place ${formes.map((f) => `« ${f} »`).join(', ')}` : 'Écrire le programme et ses arguments, ex. : npm publish *'}`);
  }
  textes(g.mcpLecture, 'gardeFous.mcpLecture');
  textes(secretsIgnores, 'secretsIgnores');
  if (!estObjet(g.parOutil)) ko('gardeFous.parOutil', 'objet attendu');
  for (const [ia, objet] of Object.entries(g.parOutil)) {
    if (!['claude', 'copilot', 'codex'].includes(ia)) ko('gardeFous.parOutil', `IA inconnue « ${ia} »`);
    familles(objet, `gardeFous.parOutil.${ia}`);
  }
}

// Contenu de .agentkit/politique.json, le seul fichier lu par le contrôle installé.
export function politiqueActive({ gardeFous, secretsIgnores }) {
  const { familles, chemins, commandes, mcpLecture, parOutil } = gardeFous;
  return { familles, chemins, commandes, mcpLecture, parOutil, secretsIgnores };
}

export const niveauPour = (politique, ia, famille) => politique.parOutil[ia]?.[famille] ?? politique.familles[famille] ?? 'autoriser';

const personnelles = (politique) => [...politique.chemins, ...politique.commandes];

// Faux si aucune règle ne peut refuser ni demander : le contrôle n'a alors pas à être installé.
export const aDesRegles = (politique) => [
  ...Object.values(politique.familles), ...Object.values(politique.parOutil).flatMap((o) => Object.values(o)), ...personnelles(politique).map((r) => r.niveau),
].some((n) => n !== 'autoriser');

export const cheminsBloques = (gardeFous) => gardeFous.chemins.filter((c) => c.niveau === 'bloquer').map((c) => c.motif);

// Lignes de la section « Ne jamais lire ni modifier » d'AGENTS.md.
export function consignes(gardeFous) {
  const secrets = gardeFous.familles.secrets ?? 'autoriser';
  return [
    ...(secrets === 'autoriser' ? [] : [`Clés et mots de passe${secrets === 'demander' ? ', sauf accord de l’utilisateur' : ''} : \`.env\` et ses variantes (les modèles comme \`.env.example\` sont permis), clés privées, identifiants cloud`]),
    ...cheminsBloques(gardeFous).map((m) => `\`${m}\``),
  ];
}

export const secretProtege = (gardeFous, chemin) => gardeFous.familles.secrets === 'bloquer' || cheminsBloques(gardeFous).some((m) => correspond(m, chemin));

// Secrets trouvés par le scan, ni protégés ni ignorés volontairement.
export const secretsExposes = (config, scan) => scan.secrets.filter((s) => !config.secretsIgnores.includes(s) && !secretProtege(config.gardeFous, s));

// Fichiers relevés par le scan qui contiennent souvent des mots de passe, sans règle ni choix de l'utilisateur.
export const sensiblesExposes = ({ gardeFous, secretsIgnores }, scan) => scan.sensibles.filter(({ chemin }) => !secretsIgnores.includes(chemin) && !gardeFous.chemins.some((r) => correspond(r.motif, chemin)));

const VERBES = { lire: 'lire', ecrire: 'modifier' };
const exemple = (a) => a.texte ?? a.outil ?? `${VERBES[a.type]} ${a.chemin}`;

// Résumé lisible : une ligne par famille, puis les règles personnelles. noms : { ia: nom affiché } des IA choisies.
export function resumer(politique, noms) {
  const lignes = FAMILLES.map((f) => {
    const ecarts = Object.keys(noms).filter((ia) => politique.parOutil[ia]?.[f.id]).map((ia) => ` ; ${noms[ia]} : ${politique.parOutil[ia][f.id]}`);
    return `${f.titre} : ${politique.familles[f.id] ?? 'non activé'}${ecarts.join('')} (ex. : ${exemple(f.exemple)})`;
  });
  for (const r of politique.chemins) lignes.push(`Règle personnelle, chemin ${r.motif} : ${r.niveau}`);
  for (const r of politique.commandes) lignes.push(`Règle personnelle, commande ${r.motif} : ${r.niveau}`);
  if (politique.mcpLecture.length) lignes.push(`Outils MCP déclarés en lecture seule, sans contrôle : ${politique.mcpLecture.join(', ')}`);
  if (politique.secretsIgnores.length) lignes.push(`Secrets volontairement non protégés : ${politique.secretsIgnores.join(', ')}`);
  return lignes;
}

// Ce que cette IA devrait demander, en clair.
export const aDemander = (politique, ia) => [
  ...FAMILLES.filter((f) => niveauPour(politique, ia, f.id) === 'demander').map((f) => f.titre),
  ...personnelles(politique).filter((r) => r.niveau === 'demander').map((r) => r.motif),
];
