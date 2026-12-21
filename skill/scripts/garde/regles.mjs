// Décide pour une action d'une IA : autoriser, demander ou bloquer. Rien n'est exécuté, aucun fichier de secrets n'est ouvert.
import fs from 'node:fs';
import path from 'node:path';
import { decouper } from './commandes.mjs';
import { correspond, correspondTexte } from './motifs.mjs';
import { developper, dossierRegenerable, entreeReelle, estIgnoreParGit, estMotif, estProtege, estTemporaire, motifSecret, nomSecret, reel, relatif, resoudre } from './chemins.mjs';
import { INTERPRETES, classer, lireGit, parmi } from './programmes.mjs';
import { deplaceSesSources, fichiersCites, fichiersModifies, lireFind } from './contenus.mjs';
import { citer, contenuScript, deballer, designe, lirePaquet, lireScript, listerPaquets } from './lanceurs.mjs';

const commande = (texte) => ({ type: 'commande', texte });
/** @type {{ id: string, titre: string, defaut: string, exemple: object }[]} */
export const FAMILLES = [
  { id: 'suppression', titre: 'Supprimer des fichiers', defaut: 'demander', exemple: commande('rm src/exemple.js') },
  { id: 'suppression-hors-projet', titre: 'Supprimer hors du projet, ou le projet entier', defaut: 'bloquer', exemple: commande('rm -rf ~') },
  { id: 'push', titre: 'Pousser vers le dépôt distant', defaut: 'demander', exemple: commande('git push') },
  { id: 'push-force', titre: 'Réécrire l’historique distant', defaut: 'bloquer', exemple: commande('git push --force') },
  { id: 'base-modification', titre: 'Modifier la base de données', defaut: 'demander', exemple: commande('psql -c "DELETE FROM exemple"') },
  { id: 'base-suppression', titre: 'Supprimer des données ou une base', defaut: 'bloquer', exemple: commande('psql -c "DROP TABLE exemple"') },
  { id: 'deploiement', titre: 'Déployer ou publier', defaut: 'demander', exemple: commande('firebase deploy') },
  { id: 'secrets', titre: 'Lire ou modifier les clés et mots de passe', defaut: 'bloquer', exemple: { type: 'lire', chemin: 'exemple-agentkit.pem' } },
  { id: 'mcp', titre: 'Utiliser un outil MCP non déclaré en lecture seule', defaut: 'demander', exemple: { type: 'mcp', outil: 'mcp__exemple__modifier' } },
  { id: 'protection', titre: 'Modifier les garde-fous ou les hooks', defaut: 'demander', exemple: { type: 'ecrire', chemin: '.agentkit/politique.json' } },
];
const RISQUES = {
  suppression: 'Des fichiers du projet peuvent être perdus.',
  'suppression-hors-projet': 'La cible est hors du projet, ou c’est le projet entier.',
  push: 'Le dépôt distant est partagé.',
  'push-force': 'Le travail déjà poussé peut être perdu.',
  'base-modification': 'Des données peuvent être changées.',
  'base-suppression': 'Des données peuvent être perdues définitivement.',
  deploiement: 'Un service en ligne peut être touché.',
  secrets: 'Les clés et mots de passe du projet sont protégés.',
  mcp: 'Cet outil n’est pas déclaré en lecture seule et peut agir hors du projet.',
  protection: 'Ces fichiers portent les garde-fous du projet.',
};

const RANG = { autoriser: 0, demander: 1, bloquer: 2 };
const LANCEURS_MAX = 10;
const SCRIPTS_MAX = 5;
const DOSSIERS_MAX = 32;
const APPELS_MAX = 20_000;
const FICHIERS_MAX = 2000;
const GIT_MAX = 10; // appels à git check-ignore
const LECTURES_MAX = 1000; // dossiers lus pour développer les motifs

// Commande douteuse : un de ces mots suffit pour demander, si la famille est active.
const MOTS_SENSIBLES = [
  [/(?<![\w-])(rm|rmdir|remove-item)\b/i, ['suppression', 'suppression-hors-projet']], [/\bpush\b/i, ['push', 'push-force']], [/\b(drop|truncate)/i, ['base-suppression', 'base-modification']],
  [/deploy/i, ['deploiement']], [/(?<!\w)\.env/i, ['secrets']], [/\.agentkit[\\/]+(politique|garde)|\.(claude[\\/]+settings|codex[\\/]+(hooks|config)|github[\\/]+(hooks|copilot))/i, ['protection']],
];

const CHANGE_DOSSIER = parmi('cd chdir pushd set-location sl push-location');
const SUPPRIME = parmi('rm rmdir unlink shred srm rimraf del erase rd remove-item ri truncate');
const AFFICHE_ENV = parmi('get-childitem gci dir ls get-item gi');
const NOM_DEPLOIEMENT = /(^|[:_-])deploy([:_-]|$)/i;
const lisible = (texte, max = 60) => { const t = texte.replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max)}…` : t; };
// Nom de fichier seul : ce qui le suit dans le même mot pourrait être une valeur (« .env=… »).
const nomAffiche = (c) => lisible(/^[\w.*?~[\]-]*/.exec(c.split(/[\\/]/).filter(Boolean).at(-1) ?? '')[0]);
const plier = process.platform === 'linux' ? (x) => x : (x) => x.toLowerCase(); // casse ignorée par les disques Windows et macOS

/**
 * Contexte d'un texte jugé :
 * dossiers : dossiers courants possibles ; inconnu : le dossier courant peut aussi être ailleurs ; distant : conteneur ou autre machine ;
 * find : points de départ du dernier find, que `{}` représente.
 */
class Juge {
  constructor(politique, racine, ia) {
    this.politique = politique; this.ia = ia;
    const absolue = path.resolve(racine);
    this.racine = reel(absolue); this.racines = [...new Set([this.racine, absolue])];
    this.verdict = { niveau: 'autoriser', famille: null, raison: '' };
    this.scripts = new Set(); this.fichiers = new Set(); this.regenerables = new Map(); this.liens = new Map();
    this.appels = 0; this.budget = { lectures: LECTURES_MAX };
  }

  // --- Verdict ---

  niveau(famille) {
    const n = this.politique.parOutil?.[this.ia]?.[famille] ?? this.politique.familles?.[famille];
    return n === undefined ? 'autoriser' : n;
  }

  retenir(niveau, famille, raison) {
    const n = Object.hasOwn(RANG, niveau) ? niveau : 'demander'; // niveau mal écrit : prudence
    if (RANG[n] > RANG[this.verdict.niveau]) this.verdict = { niveau: n, famille, raison };
  }

  signaler(famille, quoi) { this.retenir(this.niveau(famille), famille, `${quoi[0].toUpperCase()}${quoi.slice(1)}. ${RISQUES[famille]}`); }

  incertain(quoi) { this.retenir('demander', null, `${quoi}. Son effet ne peut pas être vérifié.`); }

  douter(texte) {
    for (const [mot, familles] of MOTS_SENSIBLES) {
      const famille = familles.find((f) => this.niveau(f) !== 'autoriser');
      if (famille && mot.test(texte)) this.retenir('demander', famille, `Commande impossible à analyser avec certitude, qui contient un terme sensible. ${RISQUES[famille]}`);
    }
  }

  // --- Fichiers ---

  relatifs(formes) { return [...new Set(this.racines.flatMap((r) => formes.map((f) => relatif(r, f))).filter((r) => r !== null))]; }

  possibles(ctx) { return ctx.inconnu ? [...ctx.dossiers, null] : [...ctx.dossiers]; }

  // Secrets, chemins de la politique et fichiers protégés, pour un mot vu depuis chaque dossier possible.
  examiner(mot, { ecrit = false, supprime = false }, ctx) {
    for (const dossier of this.possibles(ctx)) {
      const cle = [dossier, ecrit, supprime, ctx.distant, mot].join('\0');
      if (this.fichiers.has(cle)) continue;
      this.fichiers.add(cle);
      if (this.fichiers.size > FICHIERS_MAX) { this.incertain('Commande qui cite trop de fichiers'); return; }
      const secret = () => this.signaler('secrets', `accès à un fichier de secrets (${nomAffiche(mot)})`);
      if (motifSecret(mot)) secret();
      const abs = resoudre(mot, dossier);
      if (abs === null) { if (nomSecret(mot)) secret(); continue; }
      const cibles = [abs];
      if (estMotif(mot) && !ctx.distant) {
        cibles.push(...developper(abs, this.budget).slice(0, FICHIERS_MAX));
        if (this.budget.lectures <= 0) this.incertain('Motif de fichiers trop large');
      }
      for (const cible of cibles) {
        const formes = [...new Set([cible, reel(cible, this.liens)])];
        if (formes.some((f) => nomSecret(f) && !(this.estIgnore(f) && !ctx.distant))) secret();
        const rels = this.relatifs(formes);
        for (const { motif, niveau } of this.politique.chemins ?? []) {
          const fixe = motif.split('*')[0].replace(/^\.\//, '');
          if (rels.some((r) => correspond(plier(motif), plier(r)) || (supprime && r && plier(fixe).startsWith(`${plier(r)}/`)))) this.retenir(niveau, null, `Accès à un chemin protégé par la politique du projet (${lisible(motif)}).`);
        }
        const protege = (ecrit || supprime) && rels.find((r) => estProtege(r, supprime));
        if (protege) this.signaler('protection', `modification de ${lisible(protege)}`);
      }
    }
  }

  estIgnore(abs) { return this.relatifs([abs]).some((r) => (this.politique.secretsIgnores ?? []).some((s) => correspond(plier(s), plier(r)))); }

  regenerable(rel) {
    const dossier = dossierRegenerable(rel);
    if (dossier === null) return false;
    if (!this.regenerables.has(dossier)) this.regenerables.set(dossier, this.regenerables.size < GIT_MAX && estIgnoreParGit(this.racine, dossier));
    return this.regenerables.get(dossier);
  }

  // filtre : seule une partie du contenu est visée (find -name), la racine du projet n'est donc pas effacée entière.
  supprimer(mot, ctx, filtre = false) {
    if (!mot) return;
    if (mot.includes('{}') && ctx.find) { for (const d of ctx.find.departs) this.supprimer(mot.replaceAll('{}', d), { ...ctx, find: null }, ctx.find.filtre); return; }
    const contenu = /(^|[\\/])(\*+|\.\*)[\\/]?$/.test(mot); // « dossier/* » vide le dossier
    const base = contenu ? mot.replace(/(\*+|\.\*)[\\/]?$/, '') || '.' : mot;
    const quoi = `suppression de ${lisible(mot)}`;
    for (const dossier of this.possibles(ctx)) {
      const abs = resoudre(base, dossier);
      if (abs === null) { this.signaler('suppression', `${quoi}, dont l’emplacement est inconnu`); continue; }
      const cible = contenu || /[\\/]$/.test(mot) ? reel(abs, this.liens) : entreeReelle(abs, this.liens);
      const rel = relatif(this.racine, cible);
      if (rel === null ? ctx.distant || !estTemporaire(this.racine, cible) : rel === '' && !filtre) this.signaler('suppression-hors-projet', quoi);
      if (rel && !ctx.distant && this.regenerable(rel)) continue;
      this.signaler('suppression', quoi);
    }
  }

  // --- Commandes ---

  jugerTexte(texte, ctx) {
    if (ctx.lanceurs > LANCEURS_MAX) { this.incertain('Commande qui en lance trop d’autres'); return; }
    const { appels, douteux, incomplet } = decouper(texte);
    if (incomplet) this.incertain('Commande trop longue à analyser');
    if (douteux) this.douter(`${texte}\n${appels.map((a) => a.mots.join(' ')).join('\n')}`);
    const interne = { ...ctx, dossiers: new Set(ctx.dossiers), find: null, lit: /(?<!<)<(?![<(&])/.test(texte), ecrit: texte.includes('>') };
    for (const appel of appels) {
      if (this.verdict.niveau === 'bloquer') return; // rien de plus strict à trouver
      this.appels += 1;
      if (this.appels > APPELS_MAX) { this.incertain('Commande trop longue à analyser'); return; }
      this.jugerAppel(appel, interne);
    }
  }

  jugerAppel(appel, ctx) {
    const nom = appel.mots[0].toLowerCase().replace(/\.(cmd|bat|ps1)$/, ''); const args = appel.mots.slice(1);
    if (/[$`]/.test(nom)) this.douter(appel.mots.join(' '));
    this.jugerMotifs(nom, args);
    // Une redirection ne dit pas son sens : sans « > » dans le texte, elle ne peut que lire.
    for (const r of appel.redirections) this.examiner(r, { ecrit: ctx.ecrit }, ctx);
    if (CHANGE_DOSSIER(nom)) { this.deplacer(nom, args, ctx); return; }
    const lance = deballer(nom, args, appel.entree);
    if (lance) {
      for (const f of fichiersCites(nom, lance.avant)) this.examiner(f, {}, ctx);
      this.jugerTexte(this.avecEntree(lance.texte, appel, ctx), { ...ctx, lanceurs: ctx.lanceurs + 1, distant: ctx.distant || Boolean(lance.distant) });
      return;
    }
    const script = lireScript(nom, args);
    if (script) { this.jugerScript(script, ctx); return; }

    for (const [famille, quoi] of classer(nom, args, appel, ctx.lit)) this.signaler(famille, quoi);
    this.jugerEnvironnement(nom, args);
    this.jugerSuppressions(nom, args, ctx);
    const supprime = SUPPRIME(nom);
    for (const f of fichiersCites(nom, args, appel.entree)) this.examiner(f, { supprime }, ctx);
    for (const f of fichiersModifies(nom, args, appel.entree)) this.examiner(f, { ecrit: true, supprime: supprime || deplaceSesSources(nom) }, ctx);
    const kit = appel.mots.findIndex((m) => /(^|[\\/])agentkit\.mjs$/.test(m));
    if (kit >= 0 && kit <= 5 && (kit === 0 || INTERPRETES.test(nom)) && appel.mots.indexOf('appliquer', kit) > 0) this.signaler('protection', 'application de la configuration du kit');
  }

  // Transmet au programme lancé ce que le lanceur reçoit : texte connu, tube inconnu ou fichier.
  avecEntree(texte, appel, ctx) {
    if (appel.entree === texte) return texte; // ssh sans commande : l'entrée est le script
    const groupe = `{ ${texte}\n}`;
    if (appel.entreeInconnue) return `{ echo ${citer(appel.entree)}; cat; } | ${groupe}`;
    if (appel.entree) return `${groupe} <<< ${citer(appel.entree)}`;
    if (ctx.lit && appel.redirections.length) return `${groupe} ${appel.redirections.map((r) => `< ${citer(r)}`).join(' ')}`;
    return texte;
  }

  jugerMotifs(nom, args) {
    const regles = this.politique.commandes ?? [];
    if (!regles.length) return;
    const textes = [[nom, ...args].join(' ')];
    if (nom === 'git') { const { sous, reste } = lireGit(args); textes.push(['git', sous, ...reste].join(' ')); }
    for (const { motif, niveau } of regles) {
      const m = motif.trim().replace(/^\S+/, (x) => x.toLowerCase());
      if (textes.some((t) => correspondTexte(m, t))) this.retenir(niveau, null, `Commande visée par la politique du projet (${lisible(motif)}).`);
    }
  }

  // Les parenthèses et les conditions ne sont pas suivies : l'ancien dossier reste possible.
  deplacer(nom, args, ctx) {
    const mots = args.filter((a) => !/^-./.test(a) && !(nom !== 'pushd' && args.length > 1 && /^\/d$/i.test(a)) && !/^\+\d+$/.test(a));
    const cible = mots[0] ?? (nom === 'cd' ? '~' : null);
    if (cible === null) return;
    if (cible === '-') { ctx.inconnu ||= !ctx.deplace; return; } // retour à un dossier déjà compté
    ctx.deplace = true;
    for (const d of [...ctx.dossiers]) {
      const abs = resoudre(cible, d);
      if (abs === null || estMotif(cible) || ctx.dossiers.size >= DOSSIERS_MAX) { ctx.inconnu = true; return; }
      ctx.dossiers.add(abs);
    }
  }

  jugerEnvironnement(nom, args) {
    const affiche = nom === 'printenv' || (nom === 'env' && !args.some((a) => /^--(version|help)$/.test(a))) || (nom === 'set' && !args.length)
      || (/^(export|declare|typeset)$/.test(nom) && args.every((a) => a.startsWith('-'))) || (AFFICHE_ENV(nom) && args.some((a) => /^env:/i.test(a)));
    if (affiche) this.signaler('secrets', 'affichage des variables d’environnement');
  }

  jugerSuppressions(nom, args, ctx) {
    if (nom === 'git') { this.jugerSuppressionGit(args, ctx); return; }
    if (nom === 'find') {
      ctx.find = lireFind(args);
      if (args.includes('-delete')) for (const d of ctx.find.departs) this.supprimer(d, ctx, ctx.find.filtre);
      return;
    }
    if (nom === 'rsync' && args.some((a) => a.startsWith('--del'))) {
      const cible = args.filter((a) => !a.startsWith('-')).at(-1) ?? '';
      if (/^[^/\\]{2,}:/.test(cible)) this.signaler('suppression', 'suppression de fichiers par rsync sur une autre machine'); else this.supprimer(`${cible}/`, ctx);
      return;
    }
    if (!SUPPRIME(nom)) return;
    const fin = args.indexOf('--'); const windows = /^(del|erase|rd|rmdir)$/.test(nom);
    let cibles = args.filter((a, i) => (fin >= 0 && i > fin) || (i !== fin && !/^-./.test(a) && !(windows && /^\/[a-z](:.*)?$/i.test(a)) && !/^-(ErrorAction|ea)$/i.test(args[i - 1] ?? '')));
    if (nom === 'remove-item' || nom === 'ri') cibles = cibles.flatMap((c) => c.split(','));
    if (!cibles.length) { if (!args.some((a) => /^--(help|version)$/.test(a))) this.signaler('suppression', `suppression par ${nom} de fichiers inconnus`); return; }
    const uniques = [...new Set(cibles)];
    if (uniques.length > FICHIERS_MAX) this.incertain('Suppression de trop de fichiers à la fois');
    for (const c of uniques.slice(0, FICHIERS_MAX)) this.supprimer(c, ctx);
  }

  jugerSuppressionGit(args, ctx) {
    const { dossiers, sous, reste } = lireGit(args);
    if (reste.at(-1) === '--help') return;
    const a = (...options) => reste.some((r) => options.includes(r)); const groupe = (l) => reste.some((r) => new RegExp(`^-[a-zA-Z]*${l}`).test(r));
    const perd = {
      clean: () => !a('--dry-run') && !groupe('n'),
      rm: () => !a('--cached', '--dry-run', '-n'),
      reset: () => reste.some((r) => /^--har/.test(r)),
      checkout: () => a('--', '.', '--force') || groupe('f'),
      restore: () => !(a('--staged') || groupe('S')) || a('--worktree') || groupe('W'),
      switch: () => a('--force', '--discard-changes') || groupe('f'),
      stash: () => /^(drop|clear)$/.test(reste[0]),
      worktree: () => reste[0] === 'remove',
    };
    if (!Object.hasOwn(perd, sous) || !perd[sous]()) return;
    const quoi = `git ${sous}, qui supprime des fichiers ou des modifications non enregistrées`;
    for (const d of this.possibles(ctx)) {
      const abs = dossiers.reduce((base, x) => (base === null ? null : resoudre(x, base)), d);
      if (abs !== null && relatif(this.racine, reel(abs)) === null) this.signaler('suppression-hors-projet', quoi);
    }
    this.signaler('suppression', quoi);
  }

  // --- Scripts de package.json ---

  jugerScript({ script, suite, dossiers, filtres, tous, direct }, ctx) {
    const inconnu = () => this.incertain(`Script « ${lisible(script)} » introuvable ou illisible dans package.json`);
    if (ctx.scripts >= SCRIPTS_MAX) { this.incertain('Trop de scripts qui s’appellent entre eux'); return; }
    if (ctx.inconnu) inconnu();
    const departs = [...ctx.dossiers].map((d) => dossiers.reduce((base, x) => (base === null ? null : resoudre(x, base)), d)).filter((d) => d !== null);
    let paquets = departs.map((d) => lirePaquet(d)).filter(Boolean);
    if (filtres.length || tous) {
      const espaces = [...new Set([this.racine, ...paquets.map((p) => p.dossier)])].flatMap((d) => listerPaquets(d));
      paquets = filtres.length ? [...espaces, ...paquets].filter((p) => filtres.some((f) => departs.some((d) => designe(f, p, d)))) : espaces.length ? espaces : paquets;
    }
    if (paquets.some((p) => p.scripts === null)) inconnu();
    // Depuis un dossier où le script n'existe pas, le lancer échoue : seuls ceux qui l'ont comptent.
    const trouves = paquets.map((p) => ({ ...p, textes: p.scripts && contenuScript(p.scripts, script, suite) })).filter((p) => p.textes);
    if (trouves.length && NOM_DEPLOIEMENT.test(script)) this.signaler('deploiement', `script « ${lisible(script)} »`);
    for (const { dossier, textes } of trouves) {
      const cle = [dossier, ctx.distant, script, ...suite].join('\0');
      if (this.scripts.has(cle)) continue;
      this.scripts.add(cle);
      for (const t of textes) this.jugerTexte(t, { ...ctx, dossiers: new Set([dossier]), inconnu: false, deplace: false, scripts: ctx.scripts + 1 });
    }
    if (trouves.length) return;
    if (direct) this.jugerTexte([script, ...suite].map(citer).join(' '), { ...ctx, lanceurs: ctx.lanceurs + 1 }); // pnpm prisma : programme du projet
    if (!direct || !this.estInstalle(script, departs)) inconnu();
  }

  estInstalle(programme, dossiers) {
    if (!/^[\w.-]+$/.test(programme)) return false;
    return [this.racine, ...dossiers, ...dossiers.map((d) => lirePaquet(d)?.dossier ?? d)].some((d) => fs.existsSync(path.join(d, 'node_modules/.bin', programme)));
  }
}

/**
 * @param {{ type: 'commande', texte: string, cwd?: string } | { type: 'lire' | 'ecrire' | 'supprimer', chemin: string, cwd?: string } | { type: 'mcp', outil: string }} action
 * @param {object} politique format de `gardeFous`, avec `secretsIgnores`
 * @param {string} racine racine du projet
 * @param {string} ia claude, copilot ou codex
 * @returns {{ niveau: 'autoriser' | 'demander' | 'bloquer', famille: string | null, raison: string }} famille null : règle personnelle ou commande impossible à vérifier
 */
export function decider(action, politique, racine, ia) {
  const juge = new Juge(politique, racine, ia);
  const ctx = { dossiers: new Set([path.resolve(racine, action.cwd ?? '.')]), inconnu: false, distant: false, find: null, lanceurs: 0, scripts: 0 };
  if (action.type === 'commande') juge.jugerTexte(action.texte, ctx);
  else if (action.type === 'mcp') {
    if (!(politique.mcpLecture ?? []).includes(action.outil)) juge.signaler('mcp', `outil MCP ${lisible(String(action.outil), 100)}`);
  } else if (['lire', 'ecrire', 'supprimer'].includes(action.type) && typeof action.chemin === 'string') {
    const supprime = action.type === 'supprimer';
    if (supprime) juge.supprimer(action.chemin, ctx);
    juge.examiner(action.chemin, { ecrit: action.type === 'ecrire', supprime }, ctx);
  } else throw new Error(`Action inconnue : ${action.type}`);
  return juge.verdict;
}
