// Décide pour une action d'une IA : autoriser, demander ou bloquer. Rien n'est exécuté, aucun fichier de secrets n'est ouvert.
import os from 'node:os';
import path from 'node:path';
import { decouper } from './commandes.mjs';
import { correspond, correspondTexte } from './motifs.mjs';
import { developper, dossierRegenerable, dossierSecret, dossiersDuDepot, entreeReelle, estIgnore, estMotif, estProtege, estRacineOuMaisonDistante, estTemporaire, existe, filtreSecret, filtreTotal, motifSecret, nomSecret, reel, relatif, resoudre, resoudreDistant } from './chemins.mjs';
import { creerValeurs, definitions, effetsProprietes, motsMavenArgs, nomsTransmis, outilJava, remplacerObjectifs } from './java.mjs';
import { INTERPRETES, classer, classerCibles, estDistant, lireDocker, lireGit, parmi } from './programmes.mjs';
import { commandeRsync, consulte, creeDepuisModele, deplaceSesSources, donneUneCle, ecritFichier, fichiersCites, fichiersModifies, lireFind, nomDeCle, variablesAffichees } from './contenus.mjs';
import { citer, deballer, lanceurJava, lireScript, resoudreDossiers } from './lanceurs.mjs';
import { CARACTERES_MAX, jugerFichiersLances, jugerScript } from './scripts.mjs';
import { ouvreListeSecrete, textesDouteux } from './doutes.mjs';
import { creerSuivi } from './flux.mjs';
import { lisible, nomAffiche } from './affichage.mjs';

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

// Seules familles qui comptent dans le contenu de mvnw et gradlew : un vrai lanceur télécharge, supprime ses fichiers temporaires et lit des réglages.
const FAMILLES_LANCEUR = new Set(['base-suppression', 'push', 'push-force', 'deploiement', 'suppression-hors-projet']);
const FAMILLES_JAVA = ['base-suppression', 'base-modification', 'deploiement'];

const RANG = { autoriser: 0, demander: 1, bloquer: 2 };
const LANCEURS_MAX = 10;
const DOSSIERS_MAX = 32;
const APPELS_MAX = 20_000;
const TROP_LONGUE = `Commande trop longue ou trop imbriquée (${APPELS_MAX} programmes et 40 niveaux au plus)`;
const FICHIERS_MAX = 2000;
const GIT_MAX = 10; // dossiers dont le .gitignore est lu ; les suivants comptent comme non ignorés
const LECTURES_MAX = 1000; // dossiers lus pour développer les motifs
const COMPARAISONS_MAX = 200_000_000; // coût des comparaisons aux règles personnelles
const DEPLACEMENTS_MAX = 500; // cd suivis
const MOT_MAX = 4096; // trop long pour un chemin

// Commande douteuse : un de ces mots suffit pour demander, si la famille est active.
const MOTS_SENSIBLES = [
  [/(?<![\w-])(rm|rmdir|remove-item)\b/i, ['suppression', 'suppression-hors-projet']], [/\bpush\b/i, ['push', 'push-force']], [/\b(drop|truncate)/i, ['base-suppression', 'base-modification']],
  [/deploy/i, ['deploiement']], [/(?<!\w)\.env|\.m2[\\/]+settings(-security)?\.xml|\.gradle[\\/]+gradle\.properties|\.(netrc|pgpass|pypirc|git-credentials)\b/i, ['secrets']], [/\.agentkit[\\/]+(politique|garde)|\.(claude[\\/]+settings|codex[\\/]+(hooks|config)|github[\\/]+(hooks|copilot))/i, ['protection']],
];

const CHANGE_DOSSIER = parmi('cd chdir pushd popd set-location sl push-location');
const SUPPRIME = parmi('rm rmdir unlink shred srm rimraf del erase rd remove-item ri truncate');
const AFFICHE_ENV = parmi('get-childitem gci dir ls get-item gi');
const plier = process.platform === 'linux' ? (x) => x : (x) => x.toLowerCase(); // casse ignorée par les disques Windows et macOS

// Ce que vaut un mot qui commence par une variable définie dans la commande.
function valeursConnues(mot, ctx) {
  const [, nom, suite] = (!ctx.litteral && /^\$\{?(\w+)\}?(.*)$/s.exec(mot)) || [];
  return nom ? (ctx.valeurs?.(nom) ?? []).filter((v) => v && v.length <= MOT_MAX).map((v) => `${v}${suite}`) : [];
}

// Dossier courant de chaque shell d'une commande. Rend entrer(shell), qui place ctx dans celui d'un appel : un shell part du dossier de son parent,
// et ses déplacements restent chez lui. Les dossiers possibles, qui font au plus demander, restent communs.
function creerDossiers(ctx) {
  const lire = () => ({ principal: ctx.principal, precedent: ctx.precedent, inconnu: ctx.inconnu });
  const etats = new Map([[null, lire()]]); let courant = null;
  return (shell) => {
    if (shell === courant) return ctx;
    etats.set(courant, lire());
    const nouveaux = []; let s = shell;
    while (!etats.has(s)) { nouveaux.push(s); s = s.parent; }
    for (const n of nouveaux) etats.set(n, etats.get(s));
    courant = shell;
    return Object.assign(ctx, etats.get(shell));
  };
}

/**
 * Contexte d'un texte jugé :
 * principal : dernier dossier courant connu, il décide ; dossiers : les autres possibles, qui font au plus demander ;
 * inconnu : le dossier courant peut aussi être ailleurs ; distant : conteneur ou autre machine ; machine : autre machine seulement ;
 * scripts, lanceurs : profondeur ; parametres : arguments reçus par le script jugé ;
 * find : points de départ du dernier find, que `{}` représente ;
 * valeurs : valeurs connues des variables, voir creerValeurs() ;
 * litteral : chemin donné par un outil, lu sans les règles du shell (variables, motifs, « ~ »).
 */
class Juge {
  constructor(politique, racine, ia) {
    this.politique = politique; this.ia = ia;
    const absolue = path.resolve(racine);
    this.racine = reel(absolue); this.racines = [...new Set([this.racine, absolue])];
    this.parents = dossiersDuDepot(this.racine).slice(0, -1); // leurs réglages comptent aussi pour les IA
    this.verdict = { niveau: 'autoriser', famille: null, raison: '' };
    this.lanceur = false; // vrai pendant l'examen du contenu de mvnw ou gradlew
    this.secondaire = false; // vrai pendant l'examen depuis un dossier qui n'est pas le principal
    this.scripts = new Map(); this.ecrits = new Set(); this.paquets = new Map(); this.espaces = new Map(); this.fichiers = new Set(); this.regenerables = new Map(); this.liens = new Map();
    this.appels = 0; this.budget = { lectures: LECTURES_MAX, caracteres: CARACTERES_MAX, comparaisons: COMPARAISONS_MAX, deplacements: DEPLACEMENTS_MAX };
  }

  // --- Verdict ---

  niveau(famille) {
    const n = this.politique.parOutil?.[this.ia]?.[famille] ?? this.politique.familles?.[famille];
    return n === undefined ? 'autoriser' : n;
  }

  // limite : une limite d'analyse est dépassée, ce qui compte toujours.
  retenir(niveau, famille, raison, limite = false) {
    if (this.lanceur && !limite && !FAMILLES_LANCEUR.has(famille)) return;
    let n = Object.hasOwn(RANG, niveau) ? niveau : 'demander'; // niveau mal écrit : prudence
    if (this.secondaire && n === 'bloquer') n = 'demander';
    if (RANG[n] > RANG[this.verdict.niveau]) this.verdict = { niveau: n, famille, raison };
  }

  signaler(famille, quoi) { this.retenir(this.niveau(famille), famille, `${quoi[0].toUpperCase()}${quoi.slice(1)}. ${RISQUES[famille]}`); }

  // Une limite de l'analyse est dépassée. Ce qui n'a pas été lu peut relever d'une règle « bloquer », qu'une question ne remplace pas.
  depasser(quoi) {
    const { chemins, commandes } = this.politique;
    const refuse = Object.keys(RISQUES).some((f) => f !== 'mcp' && this.niveau(f) === 'bloquer') || [...(chemins ?? []), ...(commandes ?? [])].some((r) => r.niveau === 'bloquer');
    this.retenir(refuse ? 'bloquer' : 'demander', null, `${quoi}. Son effet ne peut pas être vérifié : si l’utilisateur la veut, il peut la lancer dans son terminal.`, true);
  }

  incertain(quoi) { this.retenir('demander', null, `${quoi}. Son effet ne peut pas être vérifié.`); }

  douter({ general, secrets }) {
    if (this.lanceur) return;
    for (const [mot, familles] of MOTS_SENSIBLES) {
      const famille = familles.find((f) => this.niveau(f) !== 'autoriser');
      if (famille && mot.test(famille === 'secrets' ? secrets : general)) this.retenir('demander', famille, `Commande impossible à analyser avec certitude, qui contient un terme sensible. ${RISQUES[famille]}`);
    }
  }

  // --- Fichiers ---

  relatifs(formes, racines = this.racines) { return [...new Set(racines.flatMap((r) => formes.map((f) => relatif(r, f))).filter((r) => r !== null))]; }

  // Règles personnelles qui visent un de ces textes, dans une limite de calcul commune à toute l'action.
  visees(regles, textes, comparer) {
    const budget = this.budget;
    if (budget.comparaisons < 0) return [];
    const trouvees = (regles ?? []).filter((r) => { const m = r.motif ?? r; return textes.some((t) => (budget.comparaisons -= 50 + m.length * t.length) >= 0 && comparer(m, t)); });
    if (budget.comparaisons < 0) this.depasser('Règles personnelles trop nombreuses pour cette commande (200 millions de comparaisons au plus)');
    return trouvees;
  }

  // Appelle action pour chaque dossier courant possible, le principal d'abord. null : dossier inconnu.
  depuisChaque(ctx, action) {
    const avant = this.secondaire;
    for (const d of new Set([ctx.principal, ...ctx.dossiers, ...(ctx.inconnu ? [null] : [])])) {
      this.secondaire = avant || d !== ctx.principal;
      action(d);
    }
    this.secondaire = avant;
  }

  // Secrets, chemins de la politique et fichiers protégés, pour un mot vu depuis chaque dossier possible.
  // creation : copie d'un modèle, admise si le fichier de secrets n'existe pas encore.
  // filtre : seulement les fichiers du dossier mot que ce filtre de recherche désigne.
  // contenu : le programme lit lui-même ce mot, un dossier de clés compte donc aussi.
  examiner(mot, { ecrit = false, supprime = false, creation = false, filtre = null, contenu = false }, ctx) {
    for (const v of valeursConnues(mot, ctx)) this.examiner(v, { ecrit, supprime, creation, filtre, contenu }, { ...ctx, valeurs: null });
    this.depuisChaque(ctx, (dossier) => {
      const cle = [dossier, ecrit, supprime, creation, contenu, ctx.distant, this.secondaire, this.lanceur, filtre, mot].join('\0');
      if (this.fichiers.has(cle)) return;
      this.fichiers.add(cle);
      if (this.fichiers.size > FICHIERS_MAX) { this.depasser(`Plus de ${FICHIERS_MAX} fichiers cités`); return; }
      const secret = () => this.signaler('secrets', `accès à un fichier de secrets (${nomAffiche(filtre ?? mot)})`);
      if (!ctx.litteral && motifSecret(mot)) secret();
      const abs = resoudre(mot, dossier, ctx.litteral);
      if (abs === null) { if (nomSecret(mot)) secret(); return; }
      if (contenu && dossierSecret(abs)) secret();
      let cibles = [abs];
      if (filtre) cibles = [path.join(abs, filtre), ...developper(filtre, this.budget, abs)];
      else if (!ctx.litteral && estMotif(mot) && !ctx.distant) cibles = [abs, ...developper(abs, this.budget)];
      if (this.budget.lectures <= 0) this.depasser(`Motif de fichiers qui parcourt plus de ${LECTURES_MAX} dossiers`);
      const nouveau = creation && !ctx.distant && !existe(abs);
      for (const cible of cibles) {
        const formes = [...new Set([cible, reel(cible, this.liens)])];
        if (!nouveau && formes.some((f) => nomSecret(f) && !(this.estIgnore(f) && !ctx.distant))) secret();
        const rels = this.relatifs(formes);
        const couvre = (m, r) => correspond(plier(m), plier(r)) || (supprime && r && plier(m.split('*')[0].replace(/^\.\//, '')).startsWith(`${plier(r)}/`));
        for (const { motif, niveau } of this.visees(this.politique.chemins, rels, couvre)) this.retenir(niveau, null, `Accès à un chemin protégé par la politique du projet (${lisible(motif)}).`);
        const protege = (ecrit || supprime) && [...rels, ...this.relatifs(formes, this.parents)].find((r) => estProtege(r, supprime));
        if (protege) this.signaler('protection', `modification de ${lisible(protege)}`);
      }
    });
  }

  // Fichiers lus par une recherche dans dossier, limitée par un filtre.
  examinerFiltre(dossier, filtre, ctx) {
    if (filtreTotal(filtre)) return;
    if (filtreSecret(filtre)) this.signaler('secrets', `recherche dans des fichiers de secrets (${nomAffiche(filtre)})`);
    this.examiner(dossier, { filtre }, ctx);
  }

  // Fichiers trouvés par le dernier find et lus par le programme qu'il lance : ceux de ses noms cherchés, ou tout le dossier.
  examinerTrouves(mot, ctx) {
    const { departs, noms } = ctx.find;
    for (const d of departs) {
      if (noms.length) for (const n of noms) this.examinerFiltre(d, n, ctx);
      else this.examiner(mot.replaceAll('{}', d), { contenu: true }, ctx);
    }
  }

  noterEcrit(mot, ctx) {
    if (this.ecrits.size > FICHIERS_MAX) { this.depasser(`Plus de ${FICHIERS_MAX} fichiers écrits`); return; }
    this.depuisChaque(ctx, (d) => { const abs = resoudre(mot, d); if (abs !== null) this.ecrits.add(reel(abs, this.liens)); });
  }

  estIgnore(abs) { return this.visees(this.politique.secretsIgnores, this.relatifs([abs]), (s, r) => correspond(plier(s), plier(r))).length > 0; }

  regenerable(rel) {
    const dossier = dossierRegenerable(rel);
    if (dossier === null) return false;
    if (!this.regenerables.has(dossier)) this.regenerables.set(dossier, this.regenerables.size < GIT_MAX && estIgnore(this.racine, dossier));
    return this.regenerables.get(dossier);
  }

  // filtre : seule une partie du contenu est visée (find -name), la racine du projet n'est donc pas effacée entière.
  supprimer(mot, ctx, filtre = false) {
    if (!mot) return;
    if (mot.includes('{}') && ctx.find) { for (const d of ctx.find.departs) this.supprimer(mot.replaceAll('{}', d), { ...ctx, find: null }, ctx.find.filtre); return; }
    const contenu = !ctx.litteral && /(^|[\\/])(\*+|\.\*)[\\/]?$/.test(mot); // « dossier/* » vide le dossier
    const base = contenu ? mot.replace(/(\*+|\.\*)[\\/]?$/, '') || '.' : mot;
    const quoi = `suppression de ${lisible(mot)}`;
    this.depuisChaque(ctx, (dossier) => {
      const abs = ctx.distant ? resoudreDistant(base, dossier) : resoudre(base, dossier, ctx.litteral);
      if (abs === null) { this.signaler('suppression', `${quoi}, dont l’emplacement est inconnu`); return; }
      if (ctx.distant) { // les dossiers d'ici ne disent rien de ceux de là-bas, sauf la racine et le dossier personnel
        if (!filtre && estRacineOuMaisonDistante(abs)) this.signaler('suppression-hors-projet', `${quoi} dans un conteneur ou sur une autre machine`);
        this.signaler('suppression', quoi);
        return;
      }
      const cible = contenu || /[\\/]$/.test(mot) ? reel(abs, this.liens) : entreeReelle(abs, this.liens);
      const rel = relatif(this.racine, cible);
      if (rel === null ? !estTemporaire(this.racine, cible) : rel === '' && !filtre) this.signaler('suppression-hors-projet', quoi);
      if (rel && this.regenerable(rel)) return;
      this.signaler('suppression', quoi);
    });
  }

  // --- Commandes ---

  // Rend le contexte à la fin du texte : un script lu par source peut changer le dossier courant.
  jugerTexte(texteRecu, ctx) {
    if (ctx.lanceurs > LANCEURS_MAX) { this.depasser(`Plus de ${LANCEURS_MAX} programmes lancés l’un par l’autre`); return ctx; }
    const resolu = ctx.distant ? texteRecu : resoudreDossiers(texteRecu, ctx.principal); const texte = resolu ?? texteRecu;
    if (resolu === null) this.depasser('Plus de 100 variables à remplacer, ou des valeurs trop longues');
    const resultat = decouper(texte); const { appels, douteux, incomplet } = resultat; const suivre = creerSuivi(appels);
    if (incomplet) this.depasser(TROP_LONGUE);
    if (douteux) this.douter(textesDouteux(texte, resultat, suivre, ctx.parametres));
    if (ouvreListeSecrete(appels, suivre)) this.douter({ general: '', secrets: '.env' });
    const interne = { ...ctx, dossiers: new Set(ctx.dossiers), find: null, suivre, lit: /(?<!<)<(?![<(&])/.test(texte), ecrit: texte.includes('>') };
    const definies = definitions(appels, resultat.horsAppels); interne.valeurs = creerValeurs(texte, definies, nomsTransmis(appels), ctx.valeurs);
    for (const [famille, quoi] of effetsProprietes(definies)) this.signaler(famille, quoi);
    for (const d of definies) if (d.startsWith('MAVEN_ARGS=')) this.jugerProgramme('mvn', motsMavenArgs(d.slice('MAVEN_ARGS='.length)), { entree: '', redirections: [] }, interne);
    const entrer = creerDossiers(interne);
    for (const appel of appels) {
      if (this.verdict.niveau === 'bloquer') return entrer(null); // rien de plus strict à trouver
      this.appels += 1;
      if (this.appels > APPELS_MAX) { this.depasser(TROP_LONGUE); return entrer(null); }
      this.jugerAppel(appel, entrer(appel.shell));
    }
    if (suivre.depasse) this.depasser('Plus de 40 commandes reliées l’une à l’autre');
    return entrer(null);
  }

  // Ce que fait un programme d'après ses arguments.
  jugerProgramme(nom, argsRecus, appel, ctx) {
    const { args, inconnu } = remplacerObjectifs(outilJava(nom), argsRecus, ctx.valeurs);
    if (inconnu && FAMILLES_JAVA.some((f) => this.niveau(f) !== 'autoriser')) this.incertain(`Objectif de ${nom} donné par une variable ou une autre commande`);
    for (const [famille, quoi] of classer(nom, args, appel, ctx.lit)) this.signaler(famille, quoi);
    if (/^(scp|rsync)$/.test(nom)) for (const v of valeursConnues(args.at(-1) ?? '', ctx)) for (const [famille, quoi] of classer(nom, [...args.slice(0, -1), v], appel, ctx.lit)) this.signaler(famille, quoi);
  }

  jugerAppel(appel, ctx) {
    this.jugerEffets(appel, ctx);
    if (!ctx.machine) return;
    // En dernier : une règle plus précise, comme la suppression, garde sa raison.
    const nom = appel.mots[0].toLowerCase(); const args = appel.mots.slice(1); const lance = deballer(nom, args, appel.entree);
    const ecrit = ctx.ecrit && appel.redirections.some((r) => r !== '/dev/null');
    if (ecrit || (lance ? lireDocker(nom, args)?.sous === 'run' : !consulte(nom, args))) this.signaler('deploiement', 'commande envoyée à une autre machine, qui peut la modifier');
  }

  jugerEffets(appel, ctx) {
    let nom = appel.mots[0].toLowerCase().replace(/\.(cmd|bat|ps1)$/, ''); let args = appel.mots.slice(1);
    const { programme } = appel; const lanceur = lanceurJava(nom, args, programme);
    if (lanceur) { if (lanceur.nom !== nom) this.jugerMotifs(nom, args, programme); ({ nom, args } = lanceur); }
    if (/[$`]/.test(nom)) this.douter({ general: appel.mots.join(' '), secrets: appel.mots.join(' ') });
    this.jugerMotifs(nom, args, programme);
    // Une redirection ne dit pas son sens : sans « > » dans le texte, elle ne peut que lire.
    for (const r of appel.redirections) { this.examiner(r, { ecrit: ctx.ecrit }, ctx); if (ctx.ecrit) this.noterEcrit(r, ctx); }
    if (CHANGE_DOSSIER(nom)) { this.deplacer(nom, args, ctx); return; }
    const lance = deballer(nom, args, appel.entree);
    if (lance) {
      for (const f of fichiersCites(nom, lance.avant)) this.examiner(f, {}, ctx);
      const recu = appel.entreeInconnue || (ctx.lit && appel.redirections.some((r) => r !== '/dev/null'));
      if (lance.machine && !lance.texte.trim() && recu) this.signaler('deploiement', 'script envoyé à une autre machine');
      this.jugerTexte(this.avecEntree(lance.texte, appel, ctx), {
        ...ctx, lanceurs: ctx.lanceurs + 1, distant: ctx.distant || Boolean(lance.distant),
        ...(lance.machine && { machine: true, principal: os.homedir(), dossiers: new Set(), inconnu: false, precedent: null }), // ssh arrive dans le dossier personnel
      });
      return;
    }
    const script = lireScript(nom, args);
    if (script) { jugerScript(this, script, ctx); return; }

    this.jugerProgramme(nom, args, appel, ctx);
    // Un nom de cible n'est qu'un indice : il fait demander, jamais bloquer pour une base.
    for (const [famille, quoi] of classerCibles(nom, args)) {
      if (famille !== 'base-suppression') this.signaler(famille, quoi);
      else if (this.niveau(famille) !== 'autoriser') this.retenir('demander', famille, `${quoi[0].toUpperCase()}${quoi.slice(1)}. ${RISQUES[famille]}`);
    }
    this.jugerEnvironnement(appel, nom, args, ctx);
    this.jugerSuppressions(nom, args, ctx);
    const supprime = SUPPRIME(nom); const copie = creeDepuisModele(nom, args);
    for (const f of fichiersCites(nom, args, appel.entree)) {
      this.examiner(f, { supprime, creation: f === copie, contenu: nom !== 'find' }, ctx);
      if (nom !== 'find' && f.includes('{}') && ctx.find) this.examinerTrouves(f, ctx); // find ~/.aws -exec cat {} +
    }
    for (const f of fichiersModifies(nom, args, appel.entree)) {
      this.examiner(f, { ecrit: true, supprime: supprime || deplaceSesSources(nom), creation: f === copie }, ctx);
      if (ecritFichier(nom)) this.noterEcrit(f, ctx);
    }
    const commandeSsh = nom === 'rsync' && commandeRsync(args);
    if (commandeSsh) this.jugerTexte(commandeSsh, { ...ctx, lanceurs: ctx.lanceurs + 1 });
    const kit = appel.mots.findIndex((m) => /(^|[\\/])agentkit\.mjs$/.test(m));
    if (kit >= 0 && kit <= 5 && (kit === 0 || INTERPRETES.test(nom)) && appel.mots.indexOf('appliquer', kit) > 0) this.signaler('protection', 'application de la configuration du kit');
    jugerFichiersLances(this, { nom, args, programme, lanceur }, ctx);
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

  // programme : tel qu'il est écrit, pour une règle comme « ./gradlew x » ou « /usr/bin/x * ».
  jugerMotifs(nom, args, programme) {
    if (!this.politique.commandes?.length) return;
    const ecrit = programme.toLowerCase();
    const textes = [nom, ...(ecrit === nom ? [] : [ecrit])].map((n) => [n, ...args].join(' '));
    if (nom === 'git') { const { sous, reste } = lireGit(args); textes.push(['git', sous, ...reste].join(' ')); }
    this.motifs ??= this.politique.commandes.map((r) => ({ ...r, motif: r.motif.trim().replace(/^\S+/, (x) => x.toLowerCase()) }));
    for (const { motif, niveau } of this.visees(this.motifs, textes, correspondTexte)) this.retenir(niveau, null, `Commande visée par la politique du projet (${lisible(motif)}).`);
  }

  // Les conditions ne sont pas suivies : l'ancien dossier reste possible.
  deplacer(nom, args, ctx) {
    this.budget.deplacements -= 1;
    if (this.budget.deplacements < 0) { this.depasser(`Plus de ${DEPLACEMENTS_MAX} changements de dossier`); ctx.inconnu = true; return; }
    const mots = args.filter((a) => !/^-./.test(a) && !(nom !== 'pushd' && args.length > 1 && /^\/d$/i.test(a)) && !/^\+\d+$/.test(a));
    const cible = mots[0] ?? (nom === 'cd' ? '~' : '-');
    if (cible === '-') {
      if (ctx.precedent) [ctx.principal, ctx.precedent] = [ctx.precedent, ctx.principal]; else ctx.inconnu = true;
      return;
    }
    const abs = estMotif(cible) ? null : resoudre(cible, ctx.principal);
    if (abs === null) { ctx.inconnu = true; return; }
    for (const d of [...ctx.dossiers]) {
      if (ctx.dossiers.size >= DOSSIERS_MAX) break;
      ctx.dossiers.add(resoudre(cible, d));
    }
    if (ctx.dossiers.size < DOSSIERS_MAX) ctx.dossiers.add(ctx.principal).add(abs);
    else { ctx.inconnu = true; this.incertain('Trop de dossiers courants possibles'); } // jamais un refus : ces dossiers font au plus demander
    ctx.precedent = ctx.principal; ctx.principal = abs;
  }

  jugerEnvironnement(appel, nom, args, ctx) {
    const cle = variablesAffichees(nom, args).find(nomDeCle); const donne = donneUneCle(nom, args); const suite = cle || donne ? ctx.suivre(appel) : {};
    if (donne) { if (suite.montre) this.signaler('secrets', `commande ${nom} dont le résultat est une clé, et qui l’affiche`); return; }
    if (suite.montre) this.signaler('secrets', `affichage de la variable ${lisible(cle)}`);
    else if (suite.inconnu && this.niveau('secrets') !== 'autoriser') this.retenir('demander', 'secrets', `La variable ${lisible(cle)} est peut-être affichée. ${RISQUES.secrets}`);
    const affiche = (nom === 'printenv' && !args.some((a) => !a.startsWith('-'))) || (nom === 'env' && !args.some((a) => /^--(version|help)$/.test(a))) || (nom === 'set' && !args.length)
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
      // hote:x, même d'une seule lettre hors Windows
      if (estDistant(cible)) this.signaler('suppression', 'suppression de fichiers par rsync sur une autre machine'); else this.supprimer(`${cible}/`, ctx);
      return;
    }
    if (!SUPPRIME(nom)) return;
    const fin = args.indexOf('--'); const windows = /^(del|erase|rd|rmdir)$/.test(nom);
    let cibles = args.filter((a, i) => (fin >= 0 && i > fin) || (i !== fin && !/^-./.test(a) && !(windows && /^\/[a-z](:.*)?$/i.test(a)) && !/^-(ErrorAction|ea)$/i.test(args[i - 1] ?? '')));
    if (nom === 'remove-item' || nom === 'ri') cibles = cibles.flatMap((c) => c.split(','));
    if (!cibles.length) { if (!args.some((a) => /^--(help|version)$/.test(a))) this.signaler('suppression', `suppression par ${nom} de fichiers inconnus`); return; }
    const uniques = [...new Set(cibles)];
    if (uniques.length > FICHIERS_MAX) this.depasser(`Plus de ${FICHIERS_MAX} fichiers à supprimer à la fois`);
    for (const c of uniques.slice(0, FICHIERS_MAX)) this.supprimer(c, ctx);
  }

  // git checkout [version] chemin : tout argument après le premier, ou l'argument unique, qui existe sur le disque.
  restaureFichier(dossiers, reste, ctx) {
    if (reste.some((r) => /^(-[bBt]|--orphan|--track(=.*)?)$/.test(r))) return false;
    const mots = reste.filter((r) => !r.startsWith('-')); let trouve = mots.length > 100;
    this.depuisChaque(ctx, (d) => {
      const base = dossiers.reduce((b, x) => (b === null ? null : resoudre(x, b)), d);
      trouve ||= (mots.length > 1 ? mots.slice(1) : mots).some((m) => { const abs = resoudre(m, base); return estMotif(m) || (abs !== null && existe(abs)); });
    });
    return trouve;
  }

  jugerSuppressionGit(args, ctx) {
    const { dossiers, sous, reste } = lireGit(args);
    if (reste.at(-1) === '--help') return;
    const a = (...options) => reste.some((r) => options.includes(r)); const groupe = (l) => reste.some((r) => new RegExp(`^-[a-zA-Z]*${l}`).test(r));
    const perd = {
      clean: () => !a('--dry-run') && !groupe('n'),
      rm: () => !a('--cached', '--dry-run', '-n'),
      reset: () => reste.some((r) => /^--har/.test(r)),
      checkout: () => a('--', '.', '--force') || groupe('f') || this.restaureFichier(dossiers, reste, ctx),
      restore: () => !(a('--staged') || groupe('S')) || a('--worktree') || groupe('W'),
      switch: () => a('--force', '--discard-changes') || groupe('f'),
      stash: () => /^(drop|clear)$/.test(reste[0]),
      worktree: () => reste[0] === 'remove',
      branch: () => groupe('D') || ((a('--delete') || groupe('d')) && (a('--force') || groupe('f'))),
    };
    if (!Object.hasOwn(perd, sous) || !perd[sous]()) return;
    const quoi = sous === 'branch' ? 'git branch, qui supprime une branche même si ses commits ne sont pas fusionnés' : `git ${sous}, qui supprime des fichiers ou des modifications non enregistrées`;
    if (!ctx.distant) this.depuisChaque(ctx, (d) => {
      const abs = dossiers.reduce((base, x) => (base === null ? null : resoudre(x, base)), d);
      if (abs !== null && relatif(this.racine, reel(abs, this.liens)) === null) this.signaler('suppression-hors-projet', quoi);
    });
    this.signaler('suppression', quoi);
  }
}

/**
 * @param {{ type: 'commande', texte: string, cwd?: string } | { type: 'lire' | 'ecrire' | 'supprimer', chemin: string, cwd?: string, litteral?: boolean, filtre?: string } | { type: 'mcp', outil: string }} action
 *   litteral : le chemin vient d'un outil et non d'un shell ; filtre : motif des fichiers lus dans le dossier chemin
 * @param {object} politique format de `gardeFous`, avec `secretsIgnores`
 * @param {string} racine racine du projet
 * @param {string} ia claude, copilot ou codex
 * @returns {{ niveau: 'autoriser' | 'demander' | 'bloquer', famille: string | null, raison: string }} famille null : règle personnelle ou commande impossible à vérifier
 */
export function decider(action, politique, racine, ia) {
  const juge = new Juge(politique, racine, ia);
  const ctx = { principal: path.resolve(racine, action.cwd ?? '.'), precedent: null, dossiers: new Set(), inconnu: false, distant: false, machine: false, find: null, lanceurs: 0, scripts: 0, parametres: '', litteral: action.litteral === true };
  if (action.type === 'commande') juge.jugerTexte(action.texte, ctx);
  else if (action.type === 'mcp') {
    if (!(politique.mcpLecture ?? []).includes(action.outil)) juge.signaler('mcp', `outil MCP ${lisible(String(action.outil), 100)}`);
  } else if (['lire', 'ecrire', 'supprimer'].includes(action.type) && typeof action.chemin === 'string') {
    const supprime = action.type === 'supprimer';
    if (supprime) juge.supprimer(action.chemin, ctx);
    juge.examiner(action.chemin, { ecrit: action.type === 'ecrire', supprime, contenu: action.type === 'lire' }, ctx);
    if (action.filtre) juge.examinerFiltre(action.chemin, action.filtre, ctx);
  } else throw new Error(`Action inconnue : ${action.type}`);
  return juge.verdict;
}
