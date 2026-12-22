#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { scanner } from './scan.mjs';
import { diffUnifie } from './diff.mjs';
import { visible } from './garde/affichage.mjs';
import adapters, { estGarde } from './adapters/index.mjs';
import { dansDepot, DOSSIER_GARDE, GARDE, POLITIQUE, estControle } from './adapters/hooks.mjs';
import { FAMILLES } from './garde/regles.mjs';
import { Erreur } from './erreur.mjs';
import { cible, ecrire, exigerUtf8, garderBom, joli, lire, lireJson, sha, unix } from './fichiers.mjs';
import { verifierPlan } from './verification.mjs';
import { ACCES, AGENTS, chargerAgents, chargerTous, code, controlerAgents, essai, exiger, lignesEssais, nomAffiche } from './agents.mjs';
import { aDesRegles, consignes, controlerPolitique, migrer, politiqueActive, proposer, resumer, secretsExposes, sensiblesExposes } from './politique.mjs';

const DEBUT = '<!-- agentkit:debut (section générée, modifier .agentkit/config.json) -->';
const FIN = '<!-- agentkit:fin -->';
const SOURCE_GARDE = fileURLToPath(new URL('./garde/', import.meta.url));
const MANIFESTE = '.agentkit/manifeste.json';
const CONFIG = '.agentkit/config.json';

function verifierOutils(outils) {
  if (!Array.isArray(outils) || !outils.length) throw new Erreur('Aucune IA choisie. Exemple : init --outils claude,copilot,codex');
  const inconnus = outils.filter((o) => !Object.hasOwn(adapters, o));
  if (inconnus.length) throw new Erreur(`IA non prise en charge : ${inconnus.join(', ')}. Disponibles : ${Object.keys(adapters).join(', ')}`);
}

export { chargerAgents, essai };

// Le reste de la configuration, relu et corrigé à la main : une valeur d'une autre forme est refusée en nommant son champ.
function controlerConfig(config) {
  const ko = (champ, m) => { throw new Erreur(`${CONFIG}, ${champ} : ${m}`); };
  const estObjet = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);
  if (typeof config.description !== 'string') ko('description', 'texte attendu');
  if (!Array.isArray(config.regles) || config.regles.some((r) => !estObjet(r) || typeof r.texte !== 'string')) ko('regles', 'liste de { texte, origine, statut } attendue');
  if (!estObjet(config.commandes)) ko('commandes', 'objet { nom: { commande, statut } } attendu');
  for (const [nom, v] of Object.entries(config.commandes)) if (!estObjet(v)) ko('commandes', `la commande ${visible(JSON.stringify(nom))} doit être un objet { commande, statut }`);
  controlerPolitique(config);
}

export function chargerConfig(racine) {
  const c = lireJson(racine, CONFIG, null);
  if (!c) throw new Erreur('Configuration absente : lancer d\'abord init --outils …');
  verifierOutils(c.outils);
  const config = migrer({ description: '', commandes: {}, regles: [], ...c });
  controlerConfig(config);
  for (const [nom, v] of Object.entries(config.commandes)) {
    if (v.statut === 'valide' && (typeof v.commande !== 'string' || !v.commande.trim())) throw new Erreur(`La commande ${visible(JSON.stringify(nom))} est validée sans texte de commande dans ${CONFIG}.`);
  }
  return config;
}

// Un lien parmi les fichiers propres au kit ferait lire, écrire ou lancer autre chose. config.json et agents/ peuvent être des liens s'ils restent dans le projet.
function refuserLiens(racine) {
  const contenu = (rel) => { try { return fs.readdirSync(path.join(racine, rel)).map((n) => `${rel}/${n}`); } catch { return []; } };
  const refuser = (rel) => { if (fs.lstatSync(path.join(racine, rel), { throwIfNoEntry: false })?.isSymbolicLink()) throw new Erreur(`${rel} est un lien symbolique : le supprimer soi-même, puis relancer.`); };
  refuser('.agentkit');
  contenu('.agentkit').filter((rel) => rel !== CONFIG && rel !== AGENTS).forEach(refuser);
  contenu(DOSSIER_GARDE).forEach(refuser);
}

// Règles pour les fichiers qui contiennent souvent des mots de passe : ajoutées à la création de la configuration, seulement signalées ensuite.
function protegerSensibles(c, scan, creation) {
  const exposes = sensiblesExposes(c, scan);
  if (!exposes.length) return [];
  const motifs = [...new Set(exposes.map((s) => s.motif))].sort(); const n = exposes.length;
  if (creation) c.gardeFous.chemins.push(...motifs.map((motif) => ({ motif, niveau: 'bloquer' })));
  const debut = `${n} ${n > 1 ? 'fichiers contiennent' : 'fichier contient'} souvent des mots de passe (repérés par leur nom, sans être ouverts)`;
  return [creation
    ? `${debut}. Lecture et modification par l'IA bloquées par ces règles : ${motifs.join(', ')}. Pour changer le niveau ou retirer une règle : gardeFous.chemins dans ${CONFIG}`
    : `${debut} et ne sont pas protégés : ${exposes.map((s) => s.chemin).join(', ')}. Aucune règle n’a été ajoutée. Pour les bloquer, ajouter à gardeFous.chemins : ${motifs.join(', ')} ; pour ne plus les signaler, les ajouter à secretsIgnores`];
}

export function init(racine, outils) {
  refuserLiens(racine);
  const scan = scanner(racine);
  const avant = lireJson(racine, CONFIG, null);
  const c = migrer({ langue: 'fr', description: '', outils: [], commandes: {}, regles: [], ...avant });
  const nouvelles = avant?.gardeFous?.familles === undefined; // proposées une fois : les choix faits ensuite sont gardés, même {}
  if (nouvelles) c.gardeFous.familles = proposer().familles;
  controlerConfig(c);
  if (outils) c.outils = [...new Set(outils)];
  verifierOutils(c.outils);
  const infos = [];
  if (nouvelles) infos.push(`Garde-fous proposés, à valider ou changer dans gardeFous.familles : ${FAMILLES.filter((f) => c.gardeFous.familles[f.id]).map((f) => `${f.titre} (${f.id} : ${f.defaut})`).join(' ; ')}`);
  const sansBase = ['base-modification', 'base-suppression'].filter((id) => !nouvelles && !(id in c.gardeFous.familles));
  if (sansBase.length) infos.push(`Familles de garde-fous absentes de gardeFous.familles, non ajoutées : ${sansBase.join(', ')} (Liquibase, Flyway, SQL : à ajouter si le projet touche une base)`);
  for (const [nom, d] of Object.entries(scan.commandes)) {
    const actuel = c.commandes[nom];
    if (!actuel) { c.commandes[nom] = { ...d, statut: 'a_valider' }; infos.push(`Commande à valider : ${nom} → ${d.commande} (${d.source})`); }
    else if (actuel.commande !== d.commande) infos.push(`Commande conservée : ${nom} → ${actuel.commande} (le scan propose ${d.commande})`);
  }
  for (const s of secretsExposes(c, scan)) infos.push(`Secret non protégé : ${s} (le bloquer dans gardeFous.chemins ou l'ajouter à secretsIgnores)`);
  infos.push(...protegerSensibles(c, scan, avant === null));
  for (const d of scan.illisibles) infos.push(`Dossier illisible, non analysé : ${d}`);
  ecrire(cible(racine, CONFIG), garderBom(lire(racine, CONFIG), joli(c)));
  ecrire(cible(racine, '.agentkit/scan.json'), joli(scan));
  ecrire(cible(racine, '.agentkit/.gitignore'), 'brouillon/\nscan.json\n');
  ecrire(cible(racine, '.agentkit/.gitattributes'), '* text=auto eol=lf\n');
  return { config: c, scan, infos };
}

function section(c) {
  const l = [DEBUT, '# Instructions du projet', ''];
  if (c.description) l.push(c.description, '');
  const cmds = Object.entries(c.commandes).filter(([, v]) => v.statut === 'valide');
  if (cmds.length) {
    l.push('## Commandes', '');
    for (const [nom, v] of cmds) l.push(`- ${nomAffiche(nom)} : ${code(v.commande)}${v.dossier && v.dossier !== '.' ? ` (depuis ${code(v.dossier)})` : ''}`);
    l.push('');
  }
  const regles = c.regles.filter((r) => r.statut === 'valide');
  if (regles.length) l.push('## Règles', '', ...regles.map((r) => `- ${r.texte}`), '');
  const interdits = consignes(c.gardeFous);
  if (interdits.length) l.push('## Ne jamais lire ni modifier', '', ...interdits.map((i) => `- ${i}`), '');
  while (l.at(-1) === '') l.pop();
  // Un repère écrit dans un texte du projet ferait remplacer le mauvais morceau, et le fichier grossirait à chaque fois.
  const [debut, ...reste] = l;
  return [debut, ...reste.map((t) => t.replace(/<!--\s*agentkit:/gi, '&lt;!-- agentkit:')), FIN].join('\n');
}

function fusionner(avant, bloc, fichier) {
  if (!avant?.trim()) return bloc + '\n';
  const i = avant.indexOf(DEBUT); const j = avant.indexOf(FIN);
  if (i === -1 && j === -1) return `${avant.trimEnd()}\n\n${bloc}\n`;
  if (i === -1 || j < i) throw new Erreur(`${fichier} : repères agentkit abîmés, les rétablir ou les supprimer`);
  return avant.slice(0, i) + bloc + avant.slice(j + FIN.length);
}

// Ajoute au plan le contrôle, sa politique et les hooks de chaque IA.
function planifierGardeFous(racine, config, manifeste, ajouter) {
  const politique = politiqueActive(config);
  const actifs = aDesRegles(politique);
  if (actifs) {
    for (const f of fs.readdirSync(SOURCE_GARDE).filter((n) => n.endsWith('.mjs')).sort()) ajouter(`${DOSSIER_GARDE}/${f}`, fs.readFileSync(path.join(SOURCE_GARDE, f), 'utf8'), true);
    ajouter(POLITIQUE, joli(politique), true);
  }
  const depot = dansDepot(racine);
  const regles = {}; const avertissements = []; const limites = {};
  for (const [ia, { hooks }] of Object.entries(adapters)) {
    const actif = actifs && config.outils.includes(ia);
    const posees = manifeste.regles?.[ia] ?? (ia === 'claude' ? { deny: manifeste.interdits ?? [] } : {}); // interdits : ancien manifeste
    // Le fichier partagé d'une IA non choisie n'est analysé que si le kit y a laissé quelque chose.
    const trace = () => !hooks.entier && (lire(racine, hooks.chemin)?.includes(DOSSIER_GARDE) || Object.values(posees).some((l) => l.length));
    if (!actif && !trace()) continue;
    const existant = hooks.entier ? null : lireJson(racine, hooks.chemin, null);
    const contexte = { actif, politique: actif ? politique : null, posees, depot };
    const apres = hooks.fusionner(existant, contexte);
    if (hooks.entier || JSON.stringify(existant ?? {}) !== JSON.stringify(apres)) ajouter(hooks.chemin, joli(apres), hooks.entier);
    if (hooks.posees) regles[ia] = hooks.posees(existant, contexte);
    if (actif) {
      limites[ia] = hooks.avertir({ politique, depot, racine });
      avertissements.push(...limites[ia].map((a) => a.texte));
    }
  }
  return { politique, actifs, regles, avertissements, limites };
}

// Un fichier propre au kit et devenu inutile est supprimé : laissé en place, un hook continuerait d'agir.
const retirable = (rel) => rel === POLITIQUE || estControle(rel) || Object.values(adapters).some((a) => a.hooks.entier && a.hooks.chemin === rel);

export function planifier(racine, remplacer = []) {
  refuserLiens(racine);
  const c = chargerConfig(racine);
  const { agents, erreurs: erreursAgents, casses } = chargerTous(racine);
  const manifeste = lireJson(racine, MANIFESTE, { fichiers: {} });
  const plan = [];
  const ajouter = (rel, contenu, entier) => {
    const avant = lire(racine, rel); const apres = entier ? contenu : garderBom(avant, contenu);
    let etat = 'modifie';
    if (avant === null) etat = 'nouveau';
    else if (apres === null) etat = 'supprime';
    else if (avant === apres || (entier && unix(avant) === unix(apres))) etat = 'identique';
    const intact = () => [avant, unix(avant)].some((t) => sha(t) === manifeste.fichiers[rel]);
    if (entier && ['modifie', 'supprime'].includes(etat) && !intact() && !remplacer.includes(rel)) etat = 'conflit';
    if (avant !== null && apres !== null && etat !== 'identique') exigerUtf8(racine, rel);
    plan.push({ rel, avant, apres, etat, entier });
  };

  const bloc = section(c);
  ajouter('AGENTS.md', fusionner(lire(racine, 'AGENTS.md'), bloc, 'AGENTS.md'));

  if (c.outils.includes('claude')) {
    const texte = lire(racine, 'CLAUDE.md');
    const memeFichier = texte !== null && fs.existsSync(path.join(racine, 'AGENTS.md')) && fs.realpathSync(path.join(racine, 'CLAUDE.md')) === fs.realpathSync(path.join(racine, 'AGENTS.md'));
    // Un CLAUDE.md présent masque AGENTS.md. On l'importe, sauf si AGENTS.md a déjà son propre contenu :
    // l'import chargerait alors deux documentations, donc seule la section générée est ajoutée.
    if (texte !== null && !memeFichier && !/(^|\s)@(\.\/)?AGENTS\.md\b/.test(texte)) {
      const agentsMd = lire(racine, 'AGENTS.md') ?? '';
      const [i, j] = [agentsMd.indexOf(DEBUT), agentsMd.indexOf(FIN)];
      const propre = i === -1 ? agentsMd : agentsMd.slice(0, i) + agentsMd.slice(j + FIN.length);
      const seulement = propre.trim() || texte.includes(DEBUT);
      ajouter('CLAUDE.md', seulement ? fusionner(texte, bloc, 'CLAUDE.md') : `@AGENTS.md\n\n${texte}`);
    }
  }
  // Le contrôle passe avant les hooks, les suppressions en dernier : un hook en place trouve toujours son contrôle.
  const garde = planifierGardeFous(racine, c, manifeste, ajouter);
  for (const o of c.outils) for (const a of agents) ajouter(adapters[o].chemin(a), adapters[o].rendre(a, c), true);

  const poses = new Set(plan.map((p) => p.rel));
  for (const rel of Object.keys(manifeste.fichiers)) if (!poses.has(rel) && retirable(rel) && lire(racine, rel) !== null) ajouter(rel, null, true);
  const prevus = new Set(plan.map((p) => p.rel));
  // Un agent illisible a gardé ses fichiers générés : ce n'est pas à lui de les faire supprimer, l'erreur le dit.
  const gardes = new Set(casses.filter((n) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(n)).flatMap((nom) => c.outils.map((o) => adapters[o].chemin({ nom }))));
  const orphelins = Object.keys(manifeste.fichiers).filter((f) => !prevus.has(f) && !gardes.has(f) && fs.existsSync(path.join(racine, f)));
  const attente = [
    ...Object.entries(c.commandes).filter(([, v]) => v.statut === 'a_valider').map(([n, v]) => `commande ${n} : ${v.commande} (trouvé dans ${v.source})`),
    ...c.regles.filter((r) => r.statut === 'a_valider').map((r) => `règle : ${r.texte} (origine : ${r.origine ?? 'inconnue'})`),
  ];
  const verdict = controlerAgents(racine, c, agents, erreursAgents);
  const code = sha(JSON.stringify(plan.map((p) => [p.rel, p.avant, p.apres, p.etat]))).slice(0, 8);
  return { config: c, plan, orphelins, attente, code, manifeste, garde, agents: verdict, avertissements: garde.avertissements, lignes: bloc.split('\n').length };
}

export function brouillon(racine, remplacer) {
  const r = planifier(racine, remplacer);
  exiger(r.agents.erreurs, 'Agents refusés, aucun brouillon écrit :');
  const base = cible(racine, '.agentkit/brouillon');
  fs.rmSync(base, { recursive: true, force: true });
  for (const p of r.plan) if (p.etat !== 'identique' && p.apres !== null) ecrire(path.join(base, p.rel), p.apres);
  return r;
}

function ecrireOuSupprimer(abs, contenu) {
  if (contenu !== null) { ecrire(abs, contenu); return; }
  fs.rmSync(abs);
  try { fs.rmdirSync(path.dirname(abs)); } catch { /* dossier encore utilisé */ }
}

// Règles de l'un ou de l'autre : { deny, ask }.
const unir = (a, b) => Object.fromEntries(Object.keys({ ...a, ...b }).map((l) => [l, [...new Set([...(a[l] ?? []), ...(b[l] ?? [])])]]));

export function appliquer(racine, code, remplacer) {
  const r = planifier(racine, remplacer);
  exiger([...r.agents.erreurs, ...r.agents.bloquants], 'Agents refusés, rien n\'a été écrit :');
  const conflits = r.plan.filter((p) => p.etat === 'conflit');
  if (conflits.length) throw new Erreur(`Modifié à la main, rien n'a été écrit : ${conflits.map((p) => p.rel).join(', ')}`);
  if (code !== r.code) throw new Erreur('Code absent ou périmé, rien n\'a été écrit. Relancer brouillon et refaire valider.');
  const ecrits = r.plan.filter((p) => p.etat !== 'identique');

  // Le manifeste suit chaque écriture. Une règle écrite par le kit doit toujours pouvoir être retirée, une règle de l'utilisateur jamais :
  // les règles d'avant valent jusqu'à l'écriture de leur fichier, celles d'après dès qu'elle a réussi, les deux seulement pendant qu'elle a lieu.
  const connus = { ...r.manifeste.fichiers };
  const regles = Object.fromEntries(Object.entries(r.garde.regles).map(([ia, { avant }]) => [ia, avant]));
  const noter = (fichiers, plus = {}) => ecrire(cible(racine, MANIFESTE), joli({ fichiers, regles: { ...regles, ...plus } }));
  try { noter(connus); } catch (e) { throw new Erreur(`${MANIFESTE} : ${e.message}. Rien n'a été écrit.`); }

  const faits = []; let enCours = null; let incertain = false;
  try {
    for (const p of ecrits) {
      enCours = p.rel;
      const ia = Object.keys(regles).find((x) => adapters[x].hooks.chemin === p.rel);
      if (ia) { noter(connus, { [ia]: unir(regles[ia], r.garde.regles[ia].apres) }); incertain = true; }
      ecrireOuSupprimer(cible(racine, p.rel), p.apres);
      faits.push(p.rel);
      if (p.entier && p.apres !== null) connus[p.rel] = sha(unix(p.apres)); else delete connus[p.rel];
      if (ia) { regles[ia] = r.garde.regles[ia].apres; enCours = MANIFESTE; noter(connus); incertain = false; }
    }
  } catch (e) {
    try { noter(connus); incertain = false; } catch { /* dit ci-dessous si cela compte */ }
    const reste = ecrits.map((p) => p.rel).filter((rel) => !faits.includes(rel));
    throw new Erreur([`Écriture interrompue sur ${enCours} : ${e.message}`, `Déjà écrit : ${faits.join(', ') || 'rien'}`, `Pas écrit : ${reste.join(', ') || 'rien'}`,
      ...(incertain ? ['Ne pas changer les règles de permission à la main avant d\'avoir relancé : le kit pourrait les prendre pour les siennes.'] : []),
      'Corriger la cause, puis relancer brouillon.'].join('\n'));
  }

  const fichiers = Object.fromEntries(r.orphelins.map((f) => [f, r.manifeste.fichiers[f]]));
  for (const p of r.plan) if (p.entier && p.apres !== null) fichiers[p.rel] = sha(unix(p.apres));
  for (const ia of Object.keys(regles)) regles[ia] = r.garde.regles[ia].apres;
  try {
    noter(fichiers);
    fs.rmSync(path.join(racine, '.agentkit/brouillon'), { recursive: true, force: true });
  } catch (e) { throw new Erreur(`Tout est écrit, sauf la mise à jour finale de .agentkit : ${e.message}\nCorriger la cause, puis relancer brouillon.`); }
  return ecrits.map((p) => p.rel);
}

export async function verifier(racine) { return verifierPlan(racine, planifier(racine)); }

export function nouvelAgent(racine, nom, { description = '', acces = 'lecture', instructions = '' }) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(nom ?? '')) throw new Erreur('Nom invalide : minuscules, chiffres et tirets, ex. relecteur-migrations');
  if (!ACCES.includes(acces)) throw new Erreur(`--acces doit valoir ${ACCES.join(', ')}`);
  const rel = `${AGENTS}/${nom}.json`;
  refuserLiens(racine);
  if (fs.existsSync(path.join(racine, rel))) throw new Erreur(`${rel} existe déjà`);
  ecrire(cible(racine, rel), joli({ nom, description, acces, instructions, sources: [], commandes: [], essai: { etat: 'non_fait' } }));
  return rel;
}

// Tout ce qui est affiché passe par ici : un texte du projet ne doit ni cacher ni imiter un message du kit.
const dire = (texte) => console.log(visible(texte));
const puces = (liste, debut = '- ') => liste.map((l) => debut + visible(l).replaceAll('\n', '<U+000A>')).join('\n');
const direListe = (liste, debut) => { if (liste.length) dire(puces(liste, debut)); };

function afficherBrouillon(racine, r) {
  if (r.attente.length) dire(`Pas encore validé, donc exclu :\n${puces(r.attente)}\n`);
  if (Object.keys(r.agents.etats).length) dire(`Agents :\n${puces(lignesEssais(r.agents.etats))}\n`);
  direListe(r.agents.alertes.filter((a) => !r.agents.alertesEssai.includes(a)), 'ALERTE ');
  const ch = r.plan.filter((p) => p.etat !== 'identique');
  if (!ch.length) { dire('Tout est à jour.'); return; }
  if (ch.some((p) => estGarde(p.rel))) {
    const noms = Object.fromEntries(r.config.outils.map((o) => [o, adapters[o].nom]));
    dire(r.garde.actifs ? `Garde-fous :\n${puces(resumer(r.garde.politique, noms))}` : 'Garde-fous : aucun, le contrôle est retiré.');
    direListe(r.avertissements, 'ATTENTION ');
    dire('');
  }
  // Le contrôle est une copie du kit : une ligne suffit, sauf pour un conflit.
  const copies = ch.filter((p) => estControle(p.rel) && p.etat !== 'conflit');
  const ligne = (titre, liste) => { if (liste.length) dire(`=== CONTRÔLE : ${DOSSIER_GARDE}/, ${titre} (${liste.length}) : ${liste.map((p) => path.posix.basename(p.rel)).join(', ')}\n`); };
  ligne('fichiers du kit copiés tels quels', copies.filter((p) => p.apres !== null));
  ligne('fichiers supprimés', copies.filter((p) => p.apres === null));
  for (const p of ch.filter((x) => !copies.includes(x))) {
    dire(`=== ${p.etat.toUpperCase()} : ${p.rel}`);
    dire(p.apres === null ? 'Fichier du kit devenu inutile, à supprimer.\n' : diffUnifie(p.avant, p.apres, p.avant === null ? null : p.rel, p.rel));
  }
  if (ch.some((p) => p.etat === 'conflit')) dire('CONFLIT : ces fichiers contiennent des changements faits à la main. Demander à l\'utilisateur avant d\'utiliser --remplacer.');
  else dire(`Rien n'est encore écrit. Après accord de l'utilisateur : appliquer --code ${r.code}`);
}

function afficherActivation(racine) {
  const { config, garde, avertissements } = planifier(racine);
  if (!garde.actifs) { dire('\nPlus aucun garde-fou actif. Ouvrir une nouvelle session dans chaque IA.'); return; }
  dire('\nGarde-fous installés. Aucune protection avant ces étapes, à faire par l\'utilisateur :');
  for (const o of config.outils) dire(`- ${adapters[o].nom} : ${adapters[o].hooks.activer}`);
  dire('Node 20 ou plus est nécessaire pour toutes les personnes qui travaillent sur le projet avec ces IA.');
  direListe(avertissements, 'ATTENTION ');
}

const AIDE = `agentkit : instructions et agents IA, validés par l'utilisateur

  scan                                analyse le projet, n'écrit rien
  init --outils claude,copilot,codex  crée ou complète .agentkit/config.json
  nouvel-agent <nom> [--description …] [--acces lecture|edition|complet] [--instructions …]
  brouillon [--remplacer a,b]         montre les changements et donne un code
  appliquer --code <code> [--remplacer a,b]
  essai <nom> --etat reussi|echoue --resume "…"  enregistre l'essai déclaré par l'IA
  verifier                            signale ce qui n'est plus à jour et prouve que les garde-fous refusent

  --racine <dossier>                  projet visé (dossier courant par défaut)`;

async function principal(argv) {
  const [commande, ...reste] = argv;
  const opts = {}; const libres = [];
  for (let i = 0; i < reste.length; i++) {
    if (!reste[i].startsWith('--')) { libres.push(reste[i]); continue; }
    const cle = reste[i].slice(2);
    if (!['racine', 'outils', 'code', 'remplacer', 'description', 'acces', 'instructions', 'etat', 'resume'].includes(cle)) throw new Erreur(`Option inconnue : --${cle}`);
    if (reste[i + 1] === undefined) throw new Erreur(`Valeur manquante pour --${cle}`);
    opts[cle] = reste[++i];
  }
  const racine = path.resolve(opts.racine ?? '.');
  const liste = (s) => s?.split(',').map((x) => x.trim()).filter(Boolean);
  switch (commande) {
    case 'scan': dire(joli(scanner(racine))); break;
    case 'init': {
      const r = init(racine, liste(opts.outils));
      dire(`IA : ${r.config.outils.map((o) => adapters[o].nom).join(', ')}`);
      direListe(r.infos);
      dire('Configuration : .agentkit/config.json'); break;
    }
    case 'nouvel-agent': dire(`Créé : ${nouvelAgent(racine, libres[0], opts)}`); break;
    case 'essai': dire(`Essai enregistré : ${essai(racine, chargerConfig(racine), libres[0], opts)}`); break;
    case 'brouillon': afficherBrouillon(racine, brouillon(racine, liste(opts.remplacer))); break;
    case 'appliquer': {
      const ecrits = appliquer(racine, opts.code, liste(opts.remplacer));
      dire(`Écrit :\n${ecrits.map((f) => `- ${f}${fs.existsSync(path.join(racine, f)) ? '' : ' (supprimé)'}`).join('\n') || '- rien, tout était à jour'}`);
      if (ecrits.some(estGarde)) afficherActivation(racine);
      break;
    }
    case 'verifier': {
      const { erreurs, alertes, preuves, controleInstalle, nonProuvees, sousReserve } = await verifier(racine);
      direListe(erreurs, 'ERREUR '); direListe(alertes, 'ALERTE '); direListe(preuves, 'PREUVE ');
      const noms = (ias) => ias.map((o) => adapters[o].nom).join(', ');
      if (!erreurs.length && nonProuvees.length) dire(`À jour, mais la protection de ${noms(nonProuvees)} n’est pas prouvée (voir les alertes).`);
      else if (!erreurs.length) dire(sousReserve.length ? `À jour, mais la protection de ${noms(sousReserve)} dépend d’une condition (voir les alertes).` : 'Tout est à jour.');
      if (!erreurs.length && controleInstalle) {
        dire('Contrôle vérifié. Reste à confirmer que ton IA l\'a chargé :');
        for (const o of chargerConfig(racine).outils) dire(`- ${adapters[o].nom} : ${adapters[o].hooks.activer}`);
      }
      process.exitCode = erreurs.length ? 1 : 0; break;
    }
    default: dire(AIDE); if (commande && commande !== 'aide' && commande !== '--help') process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try { await principal(process.argv.slice(2)); } catch (e) {
    console.error(visible(e instanceof Erreur ? `Erreur : ${e.message}` : e.stack)); process.exitCode = 1;
  }
}
