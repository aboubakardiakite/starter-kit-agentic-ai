// Ce que `verifier` constate : fichiers à jour, commandes et références encore vraies. Reçoit le plan de planifier, pour ne pas dépendre de agentkit.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { scanner } from './scan.mjs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { cheminsBloques, niveauPour, secretsExposes } from './politique.mjs';
import { lire, lireJson } from './fichiers.mjs';
import adapters from './adapters/index.mjs';
import { GARDE } from './adapters/hooks.mjs';
import { FAMILLES } from './garde/regles.mjs';

const LIGNES_MAX = 60;
const KO_MAX = 40;
const DELAI_MS = 10_000;
const POLITIQUE = '.agentkit/politique.json';
const DOSSIER_GARDE = GARDE.slice(0, GARDE.lastIndexOf('/'));

// Fichiers du contrôle : les copies du kit, la politique et les fichiers de hooks.
const estGarde = (rel) => rel.startsWith(`${DOSSIER_GARDE}/`) || rel === POLITIQUE || Object.values(adapters).some((a) => a.hooks.chemin === rel);

export async function verifierPlan(racine, r) {
  const erreurs = []; const alertes = []; const preuves = [];
  const installe = !r.garde.actifs || fs.existsSync(path.join(racine, GARDE));
  for (const p of r.plan) {
    if (!installe && estGarde(p.rel)) continue; // dit une seule fois, plus bas
    if (p.etat === 'conflit') erreurs.push(`${p.rel} a été modifié à la main`);
    else if (p.etat !== 'identique') erreurs.push(`${p.rel} n'est pas à jour`);
  }
  const scan = scanner(racine);
  const vus = scan.commandes;
  for (const x of secretsExposes(r.config, scan)) alertes.push(`Secret non protégé : ${x}`);
  for (const d of scan.illisibles) alertes.push(`Dossier illisible, non analysé : ${d}`);
  for (const f of scan.fichiersIA) if (f.ko > KO_MAX) alertes.push(`${f.chemin} pèse ${f.ko} Ko et peut être chargé à chaque session : à alléger`);
  for (const [nom, v] of Object.entries(r.config.commandes)) {
    if (v.statut === 'valide' && v.source !== 'utilisateur' && !vus[nom]) erreurs.push(`commande ${nom} introuvable dans ${v.source}`);
  }
  const texte = lire(path.join(racine, 'AGENTS.md')) ?? '';
  for (const [, ref] of texte.matchAll(/`([\w.@-]+(?:\/[\w.@-]+)+\/?)`/g)) {
    if (!cheminsBloques(r.config.gardeFous).includes(ref) && !fs.existsSync(path.join(racine, ref))) alertes.push(`AGENTS.md cite ${ref}, qui n'existe pas`);
  }
  if (r.lignes > LIGNES_MAX) alertes.push(`section générée de ${r.lignes} lignes, viser ${LIGNES_MAX} au maximum`);
  for (const f of r.orphelins) alertes.push(`${f} ne correspond plus à la configuration, à supprimer si inutile`);
  for (const a of r.attente) alertes.push(`en attente de validation : ${a}`);
  alertes.push(...r.avertissements);
  if (r.config.outils.includes('claude') && lireJson(racine, '.claude/settings.local.json', null)?.disableAllHooks === true) alertes.push('.claude/settings.local.json contient disableAllHooks : les hooks sont coupés, le contrôle ne tournera pas.');
  if (!r.garde.actifs) alertes.push('Aucun garde-fou actif : rien à prouver.');
  else if (!installe) erreurs.push(`Garde-fous proposés mais pas installés. Lancer brouillon, faire valider les changements, puis appliquer --code <code>.`);
  else await prouver(racine, r, { erreurs, alertes, preuves });
  return { erreurs, alertes, preuves };
}

// --- Preuve : le contrôle installé et les hooks installés répondent comme la politique le veut, sans rien exécuter ---

const DECISION = { bloquer: 'deny', demander: 'ask' };
const LIBELLE = { deny: 'bloqué', ask: 'accord demandé', null: 'autorisé' };
const SANS_RISQUE = { type: 'commande', texte: 'git status' };

const patch = (verbe, chemin) => `*** Begin Patch\n*** ${verbe} File: ${chemin}\n+\n*** End Patch`;
// Entrée JSON que l'outil de cette IA enverrait à son hook pour cette action : l'inverse de lireAction (garde/formats.mjs).
// Codex lit les fichiers par le shell : l'exemple de lecture lui est envoyé sous la forme d'un outil de lecture, que le contrôle juge de la même façon.
export function entreeHook(ia, action, cwd) {
  const [nom, args] = {
    commande: () => ['Bash', { command: action.texte }],
    mcp: () => [action.outil, {}],
    lire: () => ['Read', { file_path: action.chemin }],
    ecrire: () => (ia === 'codex' ? ['apply_patch', { command: patch('Add', action.chemin) }] : ['Write', { file_path: action.chemin }]),
  }[action.type]?.() ?? (() => { throw new Error(`Action à simuler non prise en charge : ${action.type}`); })();
  if (ia !== 'copilot') return { tool_name: nom, tool_input: args, cwd };
  // Copilot nomme ses outils autrement et envoie les arguments en texte JSON.
  const natif = { Bash: 'bash', Read: 'view', Write: 'edit' }[nom] ?? nom;
  return { toolName: natif, toolArgs: JSON.stringify(args.file_path ? { path: args.file_path } : args), cwd };
}

// Lance une commande, lui envoie l'entrée et ne la laisse pas dépasser le délai. Ne rejette jamais.
function lancer(commande, args, entree, options) {
  return new Promise((resolve) => {
    let sortie = ''; let erreur = ''; let fini = false; let enfant;
    const fin = (r) => { if (!fini) { fini = true; clearTimeout(minuteur); resolve({ sortie, erreur, ...r }); } };
    const minuteur = setTimeout(() => { enfant?.kill('SIGKILL'); fin({ code: null, raison: `pas de réponse après ${DELAI_MS / 1000} s` }); }, DELAI_MS);
    try { enfant = spawn(commande, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { fin({ code: null, raison: e.message }); return; }
    enfant.on('error', (e) => fin({ code: null, raison: e.message }));
    enfant.stdout.on('data', (d) => { sortie += d; });
    enfant.stderr.on('data', (d) => { erreur += d; });
    enfant.stdin.on('error', () => {}); // le processus peut finir avant d'avoir tout lu
    enfant.on('close', (code) => fin({ code }));
    enfant.stdin.end(JSON.stringify(entree));
  });
}

// Réponse du contrôle : 'deny', 'ask' ou null (rien). Une réponse illisible, un code non nul ou une panne est une erreur de lancement.
function lireReponse(r) {
  if (r.code !== 0) return { panne: r.raison ?? `code ${r.code}${r.erreur.trim() ? ` : ${r.erreur.trim().split('\n')[0].slice(0, 200)}` : ''}` };
  if (!r.sortie.trim()) return { decision: null };
  try {
    const o = JSON.parse(r.sortie);
    return { decision: (o.hookSpecificOutput ?? o).permissionDecision ?? null };
  } catch { return { panne: 'réponse illisible' }; }
}

const niveauAttendu = (politique, ia, famille) => {
  const decision = DECISION[niveauPour(politique, ia, famille)] ?? null;
  return ia === 'codex' && decision === 'ask' ? 'deny' : decision; // Codex ne sait pas demander
};

// Le hook tel qu'il est écrit dans le fichier de l'IA, pour cette plate-forme.
function commandeInstallee(racine, ia) {
  const fiche = { claude: ['command', 'command'], copilot: ['bash', 'powershell'], codex: ['command', 'commandWindows'] }[ia];
  const json = lireJson(racine, adapters[ia].hooks.chemin, null);
  const liste = ia === 'copilot' ? json?.hooks?.preToolUse : json?.hooks?.PreToolUse?.flatMap((g) => g?.hooks ?? []);
  const champ = fiche[process.platform === 'win32' ? 1 : 0];
  return (Array.isArray(liste) ? liste : []).map((h) => h?.[champ]).find((t) => typeof t === 'string' && t.replace(/\\/g, '/').includes(GARDE)) ?? null;
}

async function prouver(racine, r, { erreurs, alertes, preuves }) {
  const { politique } = r.garde;
  const outils = r.config.outils;
  const actives = FAMILLES.filter((f) => outils.some((ia) => niveauPour(politique, ia, f.id) !== 'autoriser'));
  const inactives = FAMILLES.filter((f) => !actives.includes(f));
  if (inactives.length) alertes.push(`Non protégé, par choix : ${inactives.map((f) => `${f.titre} (${f.id})`).join(' ; ')}`);

  const nom = (ia) => adapters[ia].nom;
  const taches = [];
  // 1. Le contrôle installé, un exemple par famille et par IA.
  for (const f of actives) for (const ia of outils) taches.push({ genre: 'controle', ia, famille: f, attendu: niveauAttendu(politique, ia, f.id),
    lancer: () => lancer(process.execPath, [path.join(racine, GARDE), ia], entreeHook(ia, f.exemple, racine), { cwd: racine }) });
  // 2. La ligne de hook écrite dans les réglages de l'IA, avec un exemple sans risque et un exemple refusé.
  const refuse = (ia) => actives.map((f) => ({ f, attendu: niveauAttendu(politique, ia, f.id) })).sort((a, b) => (b.attendu === 'deny') - (a.attendu === 'deny')).find((x) => x.attendu);
  for (const ia of outils) {
    const ligne = commandeInstallee(racine, ia);
    if (ligne === null) { erreurs.push(`hook absent : ${nom(ia)} (${adapters[ia].hooks.chemin} ne lance pas ${GARDE})`); continue; }
    const variantes = ia === 'claude' ? [['avec CLAUDE_PROJECT_DIR', racine], ['sans CLAUDE_PROJECT_DIR', null]] : [['', undefined]];
    for (const [etiquette, dossier] of variantes) {
      const env = { ...process.env };
      if (dossier === null) delete env.CLAUDE_PROJECT_DIR; else if (dossier) env.CLAUDE_PROJECT_DIR = dossier;
      const exemples = [{ action: SANS_RISQUE, attendu: null }];
      const pire = refuse(ia);
      if (pire) exemples.push({ action: pire.f.exemple, attendu: pire.attendu });
      for (const e of exemples) taches.push({ genre: 'hook', ia, etiquette, attendu: e.attendu,
        lancer: () => lancer(ligne, [], entreeHook(ia, e.action, racine), { cwd: racine, env, shell: true }) });
    }
  }

  // En parallèle, mais pas plus de processus que la machine n'en porte.
  const reponses = new Array(taches.length);
  let suivant = 0;
  const largeur = Math.min(8, Math.max(4, os.availableParallelism?.() ?? os.cpus().length));
  await Promise.all(Array.from({ length: Math.min(largeur, taches.length) }, async () => {
    while (suivant < taches.length) { const i = suivant++; reponses[i] = lireReponse(await taches[i].lancer()); }
  }));

  const pannes = new Set(); const ecarts = new Set(); const vus = new Map();
  taches.forEach((t, i) => {
    const { panne, decision } = reponses[i];
    const lieu = t.genre === 'controle' ? `le contrôle installé de ${nom(t.ia)}` : `le hook installé de ${nom(t.ia)}${t.etiquette ? ` (${t.etiquette})` : ''}`;
    if (panne !== undefined) {
      const cle = `${t.genre}:${t.ia}`;
      if (!pannes.has(cle)) { pannes.add(cle); erreurs.push(`${lieu} n'a pas répondu : ${panne}. Vérifier que Node 20 ou plus est installé, puis lancer brouillon.`); }
      if (t.famille) ecarts.add(t.famille.id);
      return;
    }
    if (decision !== t.attendu) {
      if (t.famille) ecarts.add(t.famille.id);
      const sujet = t.famille ? `${t.famille.titre} (${t.famille.id}) : ${lieu}` : lieu;
      erreurs.push(`${sujet} répond « ${LIBELLE[decision]} » au lieu de « ${LIBELLE[t.attendu]} »`);
      return;
    }
    if (t.famille) vus.set(`${t.famille.id}:${t.ia}`, decision);
  });

  for (const f of actives) {
    if (ecarts.has(f.id)) continue;
    const groupes = new Map();
    for (const ia of outils) { const l = LIBELLE[vus.get(`${f.id}:${ia}`) ?? null]; groupes.set(l, [...(groupes.get(l) ?? []), nom(ia)]); }
    preuves.push(`${f.id} : ${groupes.size === 1 ? [...groupes.keys()][0] : [...groupes].map(([l, ias]) => `${l} (${ias.join(', ')})`).join(', ')}`);
  }
}
