// Preuve que le contrôle installé refuse ce qu'il doit refuser : les actions sont simulées, jamais exécutées.
// Principe : un octet qui n'est pas exactement celui du kit n'est jamais lancé, et dans le doute le résultat est « non prouvé », jamais « bloqué ».
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import adapters from './adapters/index.mjs';
import { DOSSIER_GARDE, GARDE, POLITIQUE, dansDepot } from './adapters/hooks.mjs';
import { FAMILLES, decider } from './garde/regles.mjs';
import { lireAction } from './garde/formats.mjs';
import { niveauPour } from './politique.mjs';
import { lire, unix } from './fichiers.mjs';

// Chemin complet : sous Windows, un taskkill.exe posé dans le projet ne doit pas être lancé à sa place.
const TASKKILL = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
const SOURCE_GARDE = fileURLToPath(new URL('./garde/', import.meta.url));
const ESSAI_MS = 5_000; // par processus
const TOTAL_MS = 10_000; // pour tous les processus ensemble
const RANG = { autoriser: 0, demander: 1, bloquer: 2 };
const REPONSE = { bloquer: 'deny', demander: 'ask' };
const LIBELLE = { deny: 'bloqué', ask: 'accord demandé', null: 'autorisé' };
const SANS_RISQUE = { type: 'commande', texte: 'git status' };
const JOKER = /[*?[\]{}]/;

const patch = (verbe, chemin) => `*** Begin Patch\n*** ${verbe} File: ${chemin}\n+\n*** End Patch`;
// Entrée JSON que l'outil de cette IA enverrait à son hook pour cette action : l'inverse de lireAction (garde/formats.mjs).
// Codex lit les fichiers par le shell : la lecture lui est envoyée comme un outil de lecture, que le contrôle juge de la même façon.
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

// --- Processus ---

// Lance un processus avec son entrée, le tue avec toute sa descendance au délai et ne rejette jamais.
function lancer(commande, args, entree, { delai, ...options }) {
  return new Promise((resolve) => {
    const posix = process.platform !== 'win32';
    let sortie = ''; let erreur = ''; let fini = false; let enfant;
    const terminer = (r) => {
      if (fini) return;
      fini = true; clearTimeout(minuteur);
      for (const f of [enfant?.stdin, enfant?.stdout, enfant?.stderr]) f?.destroy(); // un petit-fils peut garder les tubes ouverts
      enfant?.unref();
      resolve({ sortie, erreur, ...r });
    };
    const tuer = () => {
      try {
        if (posix) process.kill(-enfant.pid, 'SIGKILL');
        else spawn(TASKKILL, ['/pid', String(enfant.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).unref();
      } catch { try { enfant.kill('SIGKILL'); } catch { /* déjà fini */ } }
    };
    const minuteur = setTimeout(() => { tuer(); terminer({ code: null, delai: true, raison: `délai dépassé (${Math.round(delai / 1000)} s)` }); }, delai);
    try {
      enfant = spawn(commande, args, { ...options, detached: posix, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...options.env, NoDefaultCurrentDirectoryInExePath: '1' } }); // cmd.exe ne cherche pas node dans le dossier du projet
    } catch (e) { terminer({ code: null, raison: e.message }); return; }
    enfant.on('error', (e) => terminer({ code: null, raison: e.code === 'ENOENT' ? `programme introuvable (${e.message})` : e.message, introuvable: e.code === 'ENOENT' }));
    enfant.stdout.on('data', (d) => { sortie += d; });
    enfant.stderr.on('data', (d) => { erreur += d; });
    enfant.stdin.on('error', () => {});
    enfant.on('close', (code) => terminer({ code }));
    enfant.stdin.end(JSON.stringify(entree));
  });
}

// Réponse du contrôle : 'deny', 'ask' ou null (rien). Sinon { panne }.
function lireReponse(r) {
  if (r.code !== 0) {
    const ligne = r.erreur.trim().split('\n')[0].slice(0, 200);
    const node = r.introuvable || r.code === 127 || r.code === 9009 || /not found|not recognized|introuvable/i.test(ligne);
    return { panne: r.raison ?? `code ${r.code}${ligne ? ` : ${ligne}` : ''}`, node, delai: r.delai === true };
  }
  if (!r.sortie.trim()) return { decision: null };
  try {
    const o = JSON.parse(r.sortie);
    return { decision: (o.hookSpecificOutput ?? o).permissionDecision ?? null };
  } catch { return { panne: 'réponse illisible' }; }
}

// --- Ce qui peut être lancé ---

// Le dossier du contrôle doit contenir exactement les fichiers du kit, octet pour octet (fins de ligne mises à part).
export function differencesControle(racine) {
  const kit = fs.readdirSync(SOURCE_GARDE).filter((n) => n.endsWith('.mjs')).sort();
  const reelle = fs.realpathSync(racine);
  // Un lien suivi par Node déplace la résolution des imports relatifs : ni dossier ni fichier du contrôle ne doit en être un.
  const lien = (rel) => { try { return fs.realpathSync(path.join(racine, rel)) !== path.join(reelle, rel); } catch { return false; } };
  const liens = ['.agentkit', DOSSIER_GARDE, POLITIQUE].filter(lien).map((rel) => `${rel} est un lien symbolique`);
  if (liens.length) return liens;
  const dossier = path.join(racine, DOSSIER_GARDE);
  let presents;
  try { presents = fs.readdirSync(dossier); } catch { return ['dossier absent']; }
  const diff = [];
  for (const n of kit) {
    if (!presents.includes(n)) { diff.push(`${n} manquant`); continue; }
    if (!fs.lstatSync(path.join(dossier, n)).isFile()) diff.push(`${n} est un lien symbolique ou n’est pas un fichier ordinaire`);
    else if (unix(lire(path.join(dossier, n))) !== unix(lire(path.join(SOURCE_GARDE, n)))) diff.push(`${n} modifié`);
  }
  for (const n of presents) if (!kit.includes(n)) diff.push(`${n} en trop`);
  return diff;
}

// Lignes de hook (une par plate-forme) d'un fichier de réglages d'IA.
function lignesDuHook(ia, json) {
  const champs = { claude: ['command', 'command'], copilot: ['bash', 'powershell'], codex: ['command', 'commandWindows'] }[ia];
  const liste = ia === 'copilot' ? json?.hooks?.preToolUse : json?.hooks?.PreToolUse?.flatMap((g) => (Array.isArray(g?.hooks) ? g.hooks : []));
  return (Array.isArray(liste) ? liste : []).map((h) => champs.map((c) => h?.[c])).filter((l) => l.some((t) => typeof t === 'string' && t.replace(/\\/g, '/').includes(GARDE)));
}

// La ligne que l'adaptateur produit aujourd'hui : c'est elle, et jamais le texte lu dans le fichier, qui est lancée.
const ligneProduite = (ia, politique, depot) => lignesDuHook(ia, adapters[ia].hooks.fusionner(null, { actif: true, politique, depot }))[0]?.[process.platform === 'win32' ? 1 : 0] ?? null;

// Décision attendue du contrôle du kit lui-même, sur la politique de la configuration, comme garde.mjs la calcule.
function attendu(ia, action, politique, racine) {
  let pire = 'autoriser';
  for (const a of lireAction(ia, entreeHook(ia, action, racine))) {
    const { niveau } = decider(a, politique, racine, ia);
    if (RANG[niveau] > RANG[pire]) pire = niveau;
  }
  return pire;
}
const enReponse = (ia, niveau) => (ia === 'codex' && niveau === 'demander' ? 'deny' : REPONSE[niveau] ?? null); // Codex ne sait pas demander

// --- Preuve ---

export async function prouver(racine, r, scan, { erreurs, alertes, preuves }) {
  const { politique, limites } = r.garde;
  const outils = r.config.outils;
  const nom = (ia) => adapters[ia].nom;
  const conditions = (ia) => (limites[ia] ?? []).map((l) => l.condition).filter(Boolean);
  const affiche = (ia) => `${nom(ia)}${conditions(ia).length ? ` (${conditions(ia).join(' ; ')})` : ''}`;

  // Familles sans effet : une seule ligne chacune des deux sortes.
  const actives = FAMILLES.filter((f) => outils.some((ia) => niveauPour(politique, ia, f.id) !== 'autoriser'));
  const sansIndice = (f) => !(f.id in politique.familles) && (f.id.startsWith('base-') ? !scan.indices.base.length : f.id === 'deploiement' && !scan.indices.deploiement.length);
  const inactives = FAMILLES.filter((f) => !actives.includes(f));
  const rien = inactives.filter(sansIndice); const choix = inactives.filter((f) => !sansIndice(f));
  const liste = (fs_) => fs_.map((f) => `${f.titre} (${f.id})`).join(' ; ');
  if (choix.length) alertes.push(`Non protégé, par choix : ${liste(choix)}`);
  if (rien.length) alertes.push(`Non activé, rien trouvé dans le projet : ${liste(rien)}`);

  // Règles personnelles : simulées si un exemple s'en tire sans risque d'erreur, c'est-à-dire sans joker.
  const regles = [];
  for (const { motif, niveau } of politique.chemins) {
    if (JOKER.test(motif)) alertes.push(`Règle personnelle, chemin ${motif} n’est pas simulée (motif avec joker)`);
    else regles.push({ id: `règle personnelle, chemin ${motif}`, action: { type: 'lire', chemin: motif.replace(/^\.\//, '').replace(/\/$/, '') }, plancher: () => niveau });
  }
  for (const { motif, niveau } of politique.commandes) {
    if (JOKER.test(motif)) alertes.push(`Règle personnelle, commande ${motif} n’est pas simulée (motif avec joker)`);
    else regles.push({ id: `règle personnelle, commande ${motif}`, action: { type: 'commande', texte: motif.trim() }, plancher: () => niveau });
  }
  const cas = [
    ...actives.map((f) => ({ id: f.id, titre: f.titre, action: f.exemple, plancher: (ia) => niveauPour(politique, ia, f.id) })),
    ...regles,
  ];

  // Contrôle : rien n'est lancé s'il diffère du kit.
  const diff = differencesControle(racine);
  if (diff.length) { erreurs.push(`Le contrôle installé (${DOSSIER_GARDE}) est différent du kit : ${diff.join(', ')}. Rien n'a été lancé : non exécuté, car différent du kit. Relancer brouillon pour le réparer.`); return; }

  // Hooks : chaque IA doit avoir dans son fichier exactement la ligne produite par le kit, et un fichier à jour.
  const depot = dansDepot(racine);
  const fiable = {}; const lignes = {};
  for (const ia of outils) {
    fiable[ia] = false;
    const coupe = (limites[ia] ?? []).some((l) => l.coupe);
    if (coupe) { erreurs.push(...limites[ia].filter((l) => l.coupe).map((l) => l.texte)); continue; }
    if ((limites[ia] ?? []).some((l) => l.incertain)) continue; // dit en alerte : non prouvé
    const chemin = adapters[ia].hooks.chemin;
    let json = null;
    try { json = JSON.parse(lire(path.join(racine, chemin)) ?? 'null'); } catch { /* fichier illisible : traité comme sans hook */ }
    const installees = lignesDuHook(ia, json);
    if (!installees.length) { erreurs.push(`hook absent : ${nom(ia)} (${chemin} ne lance pas ${GARDE})`); continue; }
    const produite = ligneProduite(ia, politique, depot);
    const colonne = process.platform === 'win32' ? 1 : 0;
    if (produite === null || !installees.some((l) => l[colonne] === produite)) { erreurs.push(`${nom(ia)} : la ligne de hook de ${chemin} est différente de celle du kit : non exécuté, car différent du kit.`); continue; }
    if (r.plan.some((p) => p.rel === chemin && p.etat !== 'identique')) continue; // déjà signalé « pas à jour » ou « modifié à la main »
    lignes[ia] = produite; fiable[ia] = true;
  }

  // Les essais.
  const taches = []; const echecs = [];
  const jugement = (ia, c) => {
    try {
      const niveau = attendu(ia, c.action, politique, racine);
      if (c.plancher && RANG[niveau] < RANG[c.plancher(ia)]) { echecs.push(`${c.titre ?? c.id}${c.titre ? ` (${c.id})` : ''} : la politique du kit n’atteint pas le niveau choisi pour ${nom(ia)} (« ${niveau} » au lieu de « ${c.plancher(ia)} »). Signaler ce défaut du kit.`); return undefined; }
      return enReponse(ia, niveau);
    } catch { echecs.push(`${c.titre ?? c.id} : le kit n’a pas pu juger l’exemple pour ${nom(ia)}.`); return undefined; }
  };
  for (const ia of outils) if (lignes[ia]) {
    const variantes = ia === 'claude' ? [['avec CLAUDE_PROJECT_DIR', racine], ['sans CLAUDE_PROJECT_DIR', null]] : [['', undefined]];
    const exemples = [{ action: SANS_RISQUE, id: 'exemple inoffensif' }, ...cas];
    const juges = exemples.map((c) => ({ c, attendu: jugement(ia, { ...c, plancher: undefined }) })).filter((x) => x.attendu !== undefined);
    const refus = juges.filter((x) => x.attendu).sort((a, b) => (b.attendu === 'deny') - (a.attendu === 'deny'))[0];
    for (const [etiquette, dossier] of variantes) {
      const env = { ...process.env };
      if (dossier === null) delete env.CLAUDE_PROJECT_DIR; else if (dossier) env.CLAUDE_PROJECT_DIR = dossier;
      for (const x of [juges.find((j) => j.c.id === 'exemple inoffensif'), refus].filter(Boolean)) taches.push({ genre: 'hook', ia, etiquette, attendu: x.attendu,
        lancer: (delai) => lancer(lignes[ia], [], entreeHook(ia, x.c.action, racine), { cwd: racine, env, shell: true, delai }) });
    }
  }
  const controlables = outils.filter((ia) => !(limites[ia] ?? []).some((l) => l.coupe));
  for (const c of cas) for (const ia of controlables) {
    const a = jugement(ia, c);
    if (a !== undefined) taches.push({ genre: 'controle', ia, cas: c, attendu: a,
      lancer: (delai) => lancer(process.execPath, [path.join(racine, GARDE), ia], entreeHook(ia, c.action, racine), { cwd: racine, env: process.env, delai }) });
  }
  erreurs.push(...echecs);

  // En parallèle, mais pas plus de processus que la machine n'en porte, et dans un temps total borné.
  const fin = Date.now() + TOTAL_MS;
  const reponses = new Array(taches.length);
  const expirees = new Set();
  let suivant = 0;
  const largeur = Math.min(8, Math.max(4, os.availableParallelism?.() ?? os.cpus().length));
  await Promise.all(Array.from({ length: Math.min(largeur, taches.length) }, async () => {
    while (suivant < taches.length) {
      const i = suivant++; const t = taches[i];
      const reste = fin - Date.now();
      if (expirees.has(t.ia) || reste <= 0) { reponses[i] = { saute: true, delai: reste <= 0 }; continue; }
      reponses[i] = lireReponse(await t.lancer(Math.min(ESSAI_MS, reste)));
      if (reponses[i].delai) expirees.add(t.ia);
    }
  }));

  const dits = new Set(); const vus = new Map();
  taches.forEach((t, i) => {
    const rep = reponses[i];
    const lieu = t.genre === 'controle' ? `le contrôle installé de ${nom(t.ia)}` : `le hook installé de ${nom(t.ia)}${t.etiquette ? ` (${t.etiquette})` : ''}`;
    const echec = () => { if (t.genre === 'hook') fiable[t.ia] = false; };
    if (rep.saute) {
      echec();
      if (!dits.has(`saute:${t.ia}`) && !expirees.has(t.ia)) { dits.add(`saute:${t.ia}`); erreurs.push(`${nom(t.ia)} : essais non lancés, délai total dépassé.`); }
      return;
    }
    if (rep.panne !== undefined) {
      echec();
      const cle = `${t.genre}:${t.ia}`;
      if (!dits.has(cle)) { dits.add(cle); erreurs.push(`${lieu} n'a pas répondu : ${rep.panne}. ${rep.node ? 'Vérifier que Node 20 ou plus est installé et accessible.' : 'Relancer brouillon pour réparer les garde-fous.'}`); }
      return;
    }
    if (rep.decision !== t.attendu) {
      echec();
      erreurs.push(`${t.cas ? `${t.cas.titre ?? t.cas.id}${t.cas.titre ? ` (${t.cas.id})` : ''} : ` : ''}${lieu} répond « ${LIBELLE[rep.decision]} » au lieu de « ${LIBELLE[t.attendu]} »`);
      return;
    }
    if (t.cas) vus.set(`${t.cas.id}:${t.ia}`, rep.decision);
  });

  for (const c of cas) {
    const groupes = new Map();
    const placer = (libelle, ia) => groupes.set(libelle, [...(groupes.get(libelle) ?? []), affiche(ia)]);
    for (const ia of outils) {
      const cle = `${c.id}:${ia}`;
      if (fiable[ia] && vus.has(cle)) placer(LIBELLE[vus.get(cle)], ia); else placer('non prouvé', ia);
    }
    if (groupes.size === 1 && groupes.has('non prouvé')) continue; // rien de prouvé : les erreurs disent pourquoi
    const ordre = [...groupes].sort(([a], [b]) => (a === 'non prouvé') - (b === 'non prouvé'));
    preuves.push(`${c.id} : ${ordre.length === 1 && !outils.some((ia) => conditions(ia).length) ? ordre[0][0] : ordre.map(([l, ias]) => `${l} (${ias.join(', ')})`).join(', ')}`);
  }
}
