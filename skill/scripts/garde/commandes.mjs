// Découpe une ligne de commande en programmes réellement appelés, sans rien exécuter.
// Deux temps : le Lecteur transforme le texte en nœuds, puis Interprete retire les préfixes, relie les tubes et ouvre `bash -c`, `eval`…
// Dans le doute (guillemet ouvert, programme inconnu, script illisible), `douteux` vaut true et ce qui a été compris est rendu quand même.
//
// Chaque appel dit où va sa sortie dans `vers`, une liste non vide de destinations { genre, lecteurs?, variable? } :
//   terminal ; fichier ; inconnue (texte mal fermé, shell qui exécute ce qu'il reçoit, >(…), sortie que personne ne lit) ;
//   tube : `lecteurs` = [{ appel, xargs }], les appels qui peuvent lire ce tube ; xargs : lancé par xargs, qui en fait ses arguments ;
//   substitution : $(…), `…` ou <(…) dans les mots ou l'entrée des `lecteurs` ; variable : affectée à `variable` ; boucle : parcourue par « for variable ».
// Une boucle « while read » est un tube, ou une substitution, dont un lecteur est `read`.
// Chaque appel dit aussi quel programme est écrit, avec son chemin, dans `programme`, et dans quel shell il tourne, dans `shell` = { parent }, null pour
// le premier : (…), $(…), bash -c et env -C en ouvrent un autre, dont les `cd` ne changent pas le dossier de la suite.
// Ces trois champs ne sont pas énumérables, pour qu'un appel reste comparable et convertible en JSON.

const IMBRICATION_MAX = 40; // $(…), `…`, ${…}
const RELECTURE_MAX = 8; // bash -c, eval, find -exec…
const ARITHMETIQUE_MAX = 1000; // chaque essai de « (( » relit le texte
const TRAVAIL_MAX = 1_000_000; // caractères relus ou recopiés et appels produits, pour toute la commande
const COUT_APPEL = 10;

const OUVRANTS = new Set(['{', 'if', 'while', 'until', 'for', 'select', 'case']);
const FERMANTS = new Set(['}', 'fi', 'done', 'esac']);
const NEUTRES = new Set(['then', 'do', 'else', 'elif', '!', 'function', 'coproc']);
const DECLARATIONS = new Set(['export', 'declare', 'typeset', 'local', 'readonly']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'ash']);
// Options des shells. Toute autre option rend le résultat douteux : le script pourrait être ailleurs que là où on le lit.
const LONGUES_SHELL = new Set(['login', 'noprofile', 'norc', 'posix', 'noediting', 'verbose', 'restricted']);
const LONGUES_VALEUR = new Set(['rcfile', 'init-file', 'emulate']);
const LETTRES_SHELL = 'abcefhiklmnoprstuvxBCDEHIOPTV';
const LETTRES_ZSH = 'acdefghiklmnoprstuvwxyBCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const AFFECTATION = /^([A-Za-z_]\w*)(\[[^\]]*\])?\+?=/;
const ENTREE_STANDARD = /^\/(dev\/stdin|dev\/fd\/0|proc\/self\/fd\/0)$/;

// Options de chaque préfixe : `valeur` consomme le mot suivant, `inerte` signifie que la suite n'est pas exécutée,
// `dossier` change le dossier de travail du programme (rendu par un appel `cd`), `racine` change la racine du système (douteux).
// Une option absente de ces listes rend le résultat douteux : on ne sait pas où commence le programme.
const PREFIXES = {
  sudo: { valeur: 'ughpCTURDrtca', drapeau: 'EHnSsibABkKPN', inerte: 'lveV', affectations: true, dossier: ['D', 'chdir'], racine: ['R', 'chroot'],
    longs: { valeur: 'user group host prompt chdir chroot role type other-user close-from command-timeout auth-type login-class', drapeau: 'preserve-env set-home non-interactive stdin shell login background askpass bell reset-timestamp preserve-groups', inerte: 'list validate edit version help' } },
  doas: { valeur: 'uCa', drapeau: 'nsL' },
  env: { valeur: 'uCSP', drapeau: 'i0v', affectations: true, dossier: ['C', 'chdir'], longs: { valeur: 'unset chdir split-string', drapeau: 'ignore-environment null debug', inerte: 'version help' } },
  command: { drapeau: 'p', inerte: 'vV' },
  builtin: {}, noglob: {}, nocorrect: {},
  exec: { valeur: 'a', drapeau: 'cl' },
  nohup: { longs: { inerte: 'version help' } },
  time: { valeur: 'fo', drapeau: 'apvqlh', longs: { valeur: 'format output', drapeau: 'append portability verbose quiet', inerte: 'version help' } },
  nice: { valeur: 'n', drapeau: '0123456789-', longs: { valeur: 'adjustment' } },
  ionice: { valeur: 'cn', drapeau: 't', inerte: 'pPu', longs: { valeur: 'class classdata', drapeau: 'ignore' } },
  timeout: { valeur: 'ks', drapeau: 'fpv', positionnels: 1, longs: { valeur: 'kill-after signal', drapeau: 'foreground preserve-status verbose', inerte: 'version help' } },
  setsid: { drapeau: 'cfw', longs: { drapeau: 'ctty fork wait' } },
  stdbuf: { valeur: 'ioe', longs: { valeur: 'input output error' } },
  xargs: { valeur: 'adEILnPsJRS', drapeau: '0rtpxo', attache: 'iel',
    longs: { valeur: 'arg-file delimiter max-args max-procs max-chars process-slot-var', drapeau: 'null no-run-if-empty verbose interactive exit open-tty replace eof max-lines show-limits', inerte: 'version help' } },
};

const ECHAPPES = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
function decoder(texte) {
  return texte.replace(/\\(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|([0-7]{1,4})|([\s\S]))/g, (brut, x, u, U, octal, c) => {
    if (c !== undefined) return ECHAPPES[c] ?? brut;
    const code = octal ? parseInt(octal, 8) & 255 : parseInt(x ?? u ?? U, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : brut;
  });
}

// texte : valeur du mot, substitutions laissées telles quelles. script : pareil, mais les substitutions y sont neutralisées
// pour ne pas être relues une seconde fois. nu : nombre de caractères de tête sans guillemets ni échappement ; cite : le mot en contient.
const nouveauMot = () => ({ texte: '', script: '', nu: 0, cite: false, variable: false, motif: false, liste: false, sous: [] });
const motSimple = (texte, script = texte, variable = false) => ({ ...nouveauMot(), texte, script, variable, cite: true });
const estNu = (mot, texte) => mot.texte === texte && !mot.cite;
function ajouter(mot, texte, nu = false) {
  if (!nu) mot.cite = true;
  if (!mot.cite) mot.nu += texte.length;
  mot.texte += texte; mot.script += texte;
}

// Barre finale non échappée : leur nombre est impair.
function finitParBarre(ligne) { let n = 0; while (ligne.at(-1 - n) === '\\') n += 1; return n % 2 === 1; }

class Lecteur {
  constructor(texte, etat, profondeur) { this.t = texte; this.i = 0; this.etat = etat; this.profondeur = profondeur; this.heredocs = []; }

  // Le découpage lui-même n'est plus sûr : aucune destination ne l'est non plus.
  douter() { this.etat.douteux = true; this.etat.ouvert = true; }

  limiter() { this.etat.depasse = true; this.douter(); }

  // Le découpage est sûr, mais pas la valeur d'un mot ou l'effet d'un programme.
  hesiter() { this.etat.douteux = true; }

  // Texte brut entre le délimiteur courant et le suivant ; `echappable` : une barre protège le caractère qui la suit.
  lireJusqua(delimiteur, echappable) {
    const debut = this.i + 1; let j = debut;
    while (j < this.t.length && this.t[j] !== delimiteur) j += echappable && this.t[j] === '\\' ? 2 : 1;
    if (j >= this.t.length) this.douter();
    this.i = Math.min(j + 1, this.t.length);
    return this.t.slice(debut, j);
  }

  lireMot() {
    const mot = nouveauMot(); const { t } = this; const debut = this.i;
    let accolade = 0;
    while (this.i < t.length) {
      const c = t[this.i]; const suivant = t[this.i + 1];
      if (c === '(' && AFFECTATION.exec(mot.texte)?.[0] === mot.texte && !mot.cite) {
        if (this.profondeur < IMBRICATION_MAX) { this.imbriquer(() => this.lireTableau(mot)); continue; }
        this.limiter();
      }
      if (' \t\n;&|()'.includes(c) || (c === '\r' && suivant === '\n')) break;
      if (c === '<' || c === '>') {
        if (suivant !== '(' || this.i !== debut) break;
        if (!this.lireProcessus(mot)) break;
      } else if (c === "'") ajouter(mot, this.lireJusqua("'"));
      else if (c === '"') { mot.cite = true; this.i += 1; this.lireEtendu(mot, '"'); }
      else if (c === '\\') this.lireEchappement(mot);
      else if (c === '$' && suivant === "'") { this.i += 1; ajouter(mot, decoder(this.lireJusqua("'", true))); }
      else if (c === '$' && suivant === '"') this.i += 1;
      else if (c === '$' || c === '`') this.lireExpansion(mot, false);
      else {
        if (c === '{') accolade = 1;
        else if (accolade && (c === ',' || (c === '.' && suivant === '.'))) accolade = 2;
        else if (c === '}' && accolade === 2) { mot.liste = true; this.hesiter(); }
        if ('*?['.includes(c)) mot.motif = true;
        ajouter(mot, c, true); this.i += 1;
      }
    }
    return mot;
  }

  lireEchappement(mot) {
    const suivant = this.t[this.i + 1];
    this.i += 2;
    if (suivant === '\n') return;
    if (suivant === undefined) { this.douter(); return; }
    // Une barre au milieu d'un mot peut être un chemin Windows : « C:\ » et « ..\ » sont gardés, le reste est ambigu.
    if (mot.texte && /[\w.;|&]/.test(suivant)) {
      if (/^([A-Za-z]:|\.\.(\\|$))/.test(mot.texte) && /[\w.]/.test(suivant)) { if (mot.texte[0] === '.') this.hesiter(); ajouter(mot, `\\${suivant}`); return; }
      this.hesiter();
    }
    ajouter(mot, suivant);
  }

  // Texte où seules les expansions comptent : guillemets doubles, heredoc et arithmétique (fin = null).
  lireEtendu(mot, fin) {
    while (this.i < this.t.length) {
      const c = this.t[this.i]; const suivant = this.t[this.i + 1];
      if (c === fin) { this.i += 1; return; }
      if (c === '\\' && suivant !== undefined && ('$`\\\n'.includes(suivant) || suivant === fin)) { if (suivant !== '\n') ajouter(mot, suivant); this.i += 2; }
      else if (c === '$' || c === '`') this.lireExpansion(mot, true);
      else { ajouter(mot, c); this.i += 1; }
    }
    if (fin) this.douter();
  }

  // Lit une substitution : ses commandes vont dans mot.sous, son texte brut reste visible dans le mot.
  substituer(mot, debut, lire) {
    mot.cite = true; mot.variable = true;
    mot.sous.push(lire());
    mot.texte += this.t.slice(debut, this.i); mot.script += '$SUBSTITUTION';
  }

  // <(…) ou >(…). Rend false quand l'imbrication est trop profonde : la suite est alors lue à plat.
  lireProcessus(mot) {
    const debut = this.i;
    if (this.profondeur >= IMBRICATION_MAX) { this.limiter(); this.i += 1; return false; }
    this.i += 2;
    this.substituer(mot, debut, () => this.imbriquer(() => this.lireListe(')')));
    return true;
  }

  imbriquer(lire) {
    this.profondeur += 1;
    const resultat = lire();
    this.profondeur -= 1;
    return resultat;
  }

  lireExpansion(mot, entreGuillemets) {
    const { t } = this; const debut = this.i;
    const trop = this.profondeur >= IMBRICATION_MAX;
    if (t[debut] === '`') {
      if (trop) { this.limiter(); mot.cite = true; this.i += 1; return; }
      const interieur = this.lireJusqua('`', true).replace(entreGuillemets ? /\\([$`\\"])/g : /\\([$`\\])/g, '$1');
      this.substituer(mot, debut, () => new Lecteur(interieur, this.etat, this.profondeur + 1).lireListe(null));
      return;
    }
    const c = t[debut + 1];
    if (c === '\\' && t[debut + 2] === '\n') this.douter(); // « $ », fin de ligne échappée, « ( » : substitution pour certains shells
    if (trop && (c === '(' || c === '{')) { this.limiter(); ajouter(mot, '$'); this.i += 1; return; }
    if (c === '(') {
      const fin = t[debut + 2] === '(' ? this.finArithmetique(debut + 3) : -1;
      if (fin >= 0) this.substituer(mot, debut, () => this.lireArithmetique(debut + 3, fin));
      else { this.i += 2; this.substituer(mot, debut, () => this.imbriquer(() => this.lireListe(')'))); }
    } else if (c === '{') {
      if (/[\s|]/.test(t[debut + 2] ?? '')) { this.douter(); this.i += t[debut + 2] === '|' ? 3 : 2; this.substituer(mot, debut, () => this.imbriquer(() => this.lireListe('}'))); } // ${ cmd; } de ksh et bash 5.3
      else this.imbriquer(() => this.lireParametre(mot, entreGuillemets));
    } else {
      const nom = /[\w@*#?$!-]/.test(c ?? '') ? (this.nomEn(debut + 1) || c) : '';
      if (nom) { mot.variable = true; this.utiliser(nom); }
      ajouter(mot, `$${nom}`); this.i = debut + 1 + nom.length;
    }
  }

  nomEn(i) { const r = /[A-Za-z_]\w*/y; r.lastIndex = i; return r.exec(this.t)?.[0] ?? ''; }

  // Une variable affectée dans la même commande peut cacher un chemin : f=.env; cat $f
  utiliser(nom) { if (this.etat.affectees.has(nom)) this.hesiter(); }

  lireParametre(mot, entreGuillemets) {
    const { t } = this; const debut = this.i; const interne = nouveauMot();
    this.i += 2;
    this.utiliser(this.nomEn(/[!#]/.test(t[this.i] ?? '') ? this.i + 1 : this.i));
    while (this.i < t.length && t[this.i] !== '}') {
      const c = t[this.i];
      if (c === '\\') this.i += 2;
      else if (c === '"') { this.i += 1; this.lireEtendu(interne, '"'); }
      else if (c === "'") {
        // Entre guillemets doubles, l'apostrophe est tantôt un caractère, tantôt un guillemet selon l'opérateur.
        if (entreGuillemets) { this.douter(); this.i += 1; } else this.lireJusqua("'");
      } else if (c === '$' || c === '`') this.lireExpansion(interne, entreGuillemets);
      else if (!entreGuillemets && (c === '<' || c === '>') && t[this.i + 1] === '(') this.lireProcessus(interne);
      else this.i += 1;
    }
    if (this.i >= t.length) this.douter();
    this.i = Math.min(this.i + 1, t.length);
    mot.cite = true; mot.variable = true; mot.sous.push(...interne.sous);
    const brut = t.slice(debut, this.i);
    mot.texte += brut; mot.script += interne.sous.length ? '$SUBSTITUTION' : brut;
  }

  // Position du « )) » fermant, ou -1 s'il s'agit de parenthèses imbriquées ordinaires.
  finArithmetique(debut) {
    this.etat.arithmetiques += 1;
    if (this.etat.arithmetiques > ARITHMETIQUE_MAX) { this.limiter(); return -1; }
    let niveau = 0;
    for (let j = debut; j < this.t.length; j += 1) {
      const c = this.t[j];
      if (c === '\\') j += 1;
      else if (c === '(') niveau += 1;
      else if (c === ')') { if (niveau === 0) return this.t[j + 1] === ')' ? j : -1; niveau -= 1; }
    }
    return -1;
  }

  lireArithmetique(debut, fin) {
    const interne = nouveauMot();
    new Lecteur(this.t.slice(debut, fin), this.etat, this.profondeur + 1).lireEtendu(interne, null);
    this.i = fin + 2;
    return interne.sous.flat();
  }

  lireTableau(mot) {
    this.i += 1; mot.cite = true; mot.variable = true;
    while (this.i < this.t.length) {
      this.sauterBlancs();
      const c = this.t[this.i];
      if (c === ')') { this.i += 1; return; }
      if (c === '\n') this.finirLigne();
      else if (c === '#') this.sauterCommentaire();
      else { const avant = this.i; const element = this.lireMot(); mot.sous.push(...element.sous); this.etat.autres.push(element.texte); if (this.i === avant) break; }
    }
    this.douter();
  }

  lireOperateur(motif) { motif.lastIndex = this.i; const [signe] = motif.exec(this.t); this.i += signe.length; return signe; }

  sauterBlancs() {
    for (;;) {
      const c = this.t[this.i];
      if (c === ' ' || c === '\t' || (c === '\r' && this.t[this.i + 1] === '\n')) this.i += 1;
      else if (c === '\\' && this.t[this.i + 1] === '\n') this.i += 2;
      else return;
    }
  }

  sauterCommentaire() { const fin = this.t.indexOf('\n', this.i); this.i = fin < 0 ? this.t.length : fin; }

  lireLigne() {
    const fin = this.t.indexOf('\n', this.i);
    const ligne = this.t.slice(this.i, fin < 0 ? this.t.length : fin);
    this.i = fin < 0 ? this.t.length : fin + 1;
    return ligne;
  }

  finirLigne() {
    this.i += 1;
    for (const h of this.heredocs.splice(0)) {
      let corps = ''; let trouve = false;
      while (!trouve && this.i < this.t.length) {
        // Sans guillemets au délimiteur, bash joint une ligne finie par une barre à la suivante avant de chercher la fin ; dash non.
        const morceaux = [this.lireLigne()]; let ambigu = false;
        while (!h.cite && this.i < this.t.length && finitParBarre(morceaux.at(-1))) {
          morceaux.push(morceaux.pop().slice(0, -1), this.lireLigne());
          ambigu ||= morceaux.at(-1).trim() === h.delimiteur;
        }
        let ligne = morceaux.join('');
        if (h.tabulations) ligne = ligne.replace(/^\t+/, '');
        if (ligne.replace(/\r$/, '') === h.delimiteur) { trouve = true; ambigu ||= morceaux.length > 1; } else corps += `${ligne}\n`;
        if (ambigu) this.douter();
      }
      if (!trouve) this.douter();
      if (h.cite) ajouter(h.mot, corps);
      else new Lecteur(corps, this.etat, this.profondeur + 1).lireEtendu(h.mot, null);
    }
  }

  lireHeredoc(noeud) {
    const tabulations = this.t[this.i] === '-';
    if (tabulations) this.i += 1;
    this.sauterBlancs();
    let delimiteur = ''; let cite = false;
    while (this.i < this.t.length && !/[\s;&|()<>]/.test(this.t[this.i])) {
      const c = this.t[this.i];
      if (c === "'" || c === '"') { cite = true; delimiteur += this.lireJusqua(c); }
      else if (c === '\\') { cite = true; delimiteur += this.t[this.i + 1] ?? ''; this.i += 2; }
      else { delimiteur += c; this.i += 1; }
    }
    if (!delimiteur && !cite) this.douter();
    const mot = nouveauMot();
    this.heredocs.push({ delimiteur, cite, tabulations, mot });
    noeud.flux = { mot, suffixe: '' }; noeud.motsLies.push(mot);
  }

  lireRedirection(noeud) {
    const signe = this.lireOperateur(/&>>?|<<<|<<|<>|<&|<|>>|>\||>&|>/y);
    const sortie = signe.includes('>') && signe !== '<>' && /^1?$/.test(noeud.descripteur); noeud.descripteur = '';
    if (signe === '<<') { this.lireHeredoc(noeud); return; }
    this.sauterBlancs();
    const mot = this.lireMot();
    noeud.motsLies.push(mot);
    if (signe === '<<<') { noeud.flux = { mot, suffixe: '\n' }; return; }
    if (sortie && /^(\d+|\/dev\/(std\w+|tty|fd\/\d+))$/.test(mot.texte)) noeud.sorties.push(TERMINAL);
    else if (sortie) noeud.sorties.push(mot.texte.startsWith('>(') ? INCONNUE : FICHIER);
    if (signe.endsWith('&') && /^(\d*-|\d+)$/.test(mot.texte)) return;
    if (!mot.texte && !mot.cite) { this.douter(); return; }
    noeud.redirections.push(mot.texte);
    if (signe === '<' || signe === '<>') noeud.flux = { fichier: true };
  }

  // Rend les nœuds jusqu'à `fin` (')', '}' ou null pour tout lire). Un nœud est une commande, ou l'ouverture ou la fermeture d'un groupe.
  lireListe(fin) {
    const { t } = this; const noeuds = []; const pile = [];
    let parentheses = 0; let tube = null; let ferme = null; let noeud; let enTete;
    const nouveau = () => { noeud = { mots: [], redirections: [], flux: null, motsLies: [], sorties: [], descripteur: '' }; enTete = ''; };
    nouveau();
    const finir = (separateur) => {
      const vide = !noeud.mots.length && !noeud.motsLies.length && !noeud.redirections.length;
      let dernier = ferme;
      if (ferme && !noeud.mots.length) {
        ferme.redirections.push(...noeud.redirections); ferme.motsLies.push(...noeud.motsLies); ferme.sorties.push(...noeud.sorties);
        ferme.flux = noeud.flux ?? ferme.flux;
      } else if (!vide) {
        if (enTete === 'for' || enTete === 'select') { noeud.boucle = noeud.mots[0]?.texte; this.etat.affectees.add(noeud.boucle); }
        for (const m of noeud.mots) {
          const a = AFFECTATION.exec(m.texte);
          if (a) this.etat.affectees.add(a[1]); else if (!DECLARATIONS.has(noeud.mots[0].texte)) break;
        }
        if (ferme) this.hesiter(); // mot collé à une fermeture : « (Get-Item x).Delete() »
        if (enTete) { noeud.motsLies.push(...noeud.mots); noeud.mots = []; }
        noeud.source = tube; noeuds.push(noeud); dernier = noeud;
      }
      if (separateur === '|') { tube = dernier ?? {}; tube.canal = { genre: 'tube', lecteurs: [] }; }
      else if (!(separateur === '\n' && vide && !ferme)) tube = null;
      ferme = null; nouveau();
    };
    const ouvrir = (type) => {
      const groupe = { type, source: tube, redirections: [], motsLies: [], sorties: [], flux: null, debut: 0, fin: 0 };
      if (type === '(') parentheses += 1;
      pile.push(groupe); noeuds.push({ ouvre: groupe }); tube = null; ferme = null; nouveau();
    };
    const fermer = () => {
      finir(';');
      const groupe = pile.pop();
      if (!groupe) { this.douter(); return; }
      if (groupe.type === '(') parentheses -= 1;
      noeuds.push({ ferme: groupe }); ferme = groupe;
    };
    const auDebut = () => noeud.mots.length === 0 || (estNu(noeud.mots[0], 'time') && (noeud.mots.length === 1 || (noeud.mots.length === 2 && estNu(noeud.mots[1], '-p'))));
    const terminer = () => { finir(';'); if (pile.length) this.douter(); return noeuds; };

    while (this.i < t.length) {
      this.sauterBlancs();
      const c = t[this.i]; const deux = t.slice(this.i, this.i + 2);
      if (c === undefined) break;
      if (c === '#') this.sauterCommentaire();
      else if (c === '\n') { finir('\n'); this.finirLigne(); }
      else if (c === ')') {
        this.i += 1;
        if (parentheses) { while (pile.at(-1).type !== '(') { this.douter(); fermer(); } fermer(); }
        else if (fin === ')') return terminer();
        else { this.douter(); finir(';'); }
      } else if (c === '(') {
        if (enTete === 'fonction' || (noeud.mots.length === 1 && !noeud.motsLies.length && this.estFonction())) { if (ferme) this.douter(); this.i = t.indexOf(')', this.i) + 1 || t.length; nouveau(); continue; }
        const libre = auDebut();
        const arith = deux === '((' && (libre || enTete === 'for') ? this.finArithmetique(this.i + 2) : -1;
        if (arith >= 0) { const m = nouveauMot(); m.sous.push(this.lireArithmetique(this.i + 2, arith)); noeud.motsLies.push(m); if (libre) noeud.mots = []; continue; }
        if (!libre) { this.douter(); finir(';'); }
        this.i += 1; ouvrir('(');
      } else if (deux === '&>' || ((c === '<' || c === '>') && t[this.i + 1] !== '(')) this.lireRedirection(noeud);
      else if (c === ';' || c === '&' || c === '|') {
        const s = this.lireOperateur(/;;&|;;|;&|;|&&|&|\|\||\|&|\|/y);
        finir(s === '|&' ? '|' : s);
        if (/^;[;&]/.test(s)) { if (pile.at(-1)?.type === 'case') this.lireMotifCase(noeud); else this.douter(); }
      } else {
        const debut = this.i; const mot = this.lireMot();
        if (this.i === debut) { this.douter(); this.i += 1; continue; }
        if (/[<>]/.test(t[this.i] ?? '') && t[this.i + 1] !== '(' && !mot.cite && /^(\d+|\{\w+\})$/.test(mot.texte)) { noeud.descripteur = mot.texte; continue; } // 2>, {fd}>
        const cle = mot.cite ? '' : mot.texte;
        if (cle === '}' && pile.at(-1)?.type === '{') { fermer(); continue; }
        if (cle === '}' && fin === '}' && !pile.length) return terminer();
        if (enTete === 'fonction') { nouveau(); continue; }
        if (cle === '{' && !auDebut()) { this.hesiter(); finir(';'); ouvrir('{'); continue; } // bloc PowerShell, ou coproc NOM { …
        if (noeud.mots.length === 1 && ((cle === 'do' && enTete === 'for') || (cle === 'in' && enTete === 'case'))) { finir(';'); if (cle === 'in') this.lireMotifCase(noeud); continue; }
        if (auDebut() && !enTete) {
          if (OUVRANTS.has(cle)) { ouvrir(cle); if (['for', 'select', 'case'].includes(cle)) enTete = cle; continue; }
          if (FERMANTS.has(cle)) { fermer(); continue; }
          if (NEUTRES.has(cle)) { noeud.mots = []; if (cle === 'function') enTete = 'fonction'; continue; }
          if (cle === '[[' && !noeud.mots.length) { this.lireTest(noeud, mot); continue; }
        }
        noeud.mots.push(mot);
      }
    }
    if (fin || this.heredocs.length) this.douter();
    return terminer();
  }

  // « nom () » : les parenthèses sont vides.
  estFonction() { let j = this.i + 1; while (this.t[j] === ' ' || this.t[j] === '\t') j += 1; return this.t[j] === ')'; }

  // Après `in` ou `;;` : saute « motif | motif) » ; ses substitutions sont exécutées, elles vont dans le nœud suivant.
  lireMotifCase(noeud) {
    let premier = true;
    while (this.i < this.t.length) {
      this.sauterBlancs();
      const c = this.t[this.i];
      if (c === '\n') this.finirLigne();
      else if (c === '#' && premier) this.sauterCommentaire();
      else if (c === ')') { this.i += 1; return; }
      else if (c === '|' || (c === '(' && premier)) { this.i += 1; premier = false; }
      else {
        const debut = this.i; const mot = this.lireMot();
        if (premier && estNu(mot, 'esac')) { this.i = debut; return; }
        if (this.i === debut) { this.douter(); return; }
        if (mot.sous.length) noeud.motsLies.push(mot); else this.etat.autres.push(mot.texte);
        premier = false;
      }
    }
    this.douter();
  }

  // [[ … ]] : && || ( ) < > n'y séparent pas des commandes.
  lireTest(noeud, ouverture) {
    noeud.mots = [ouverture];
    while (this.i < this.t.length) {
      this.sauterBlancs();
      const c = this.t[this.i];
      if (c === undefined || c === ';') break;
      if (c === '\n') this.finirLigne();
      else if ('&|()'.includes(c) || ('<>'.includes(c) && this.t[this.i + 1] !== '(')) this.i += 1;
      else {
        const debut = this.i; const mot = this.lireMot();
        if (this.i === debut) this.i += 1; else noeud.mots.push(mot);
        if (estNu(mot, ']]')) return;
      }
    }
    this.douter();
  }
}

// --- Interprétation ---

// Texte reçu ou écrit par un programme. sur : contenu complet et exact ; previsible : assez connu pour être jugé sans être
// rejoué (groupe d'une seule commande) ; tube : reçu par un tube.
const INCONNU = { texte: '', script: '', sur: false };
const TERMINAL = { genre: 'terminal' }; const FICHIER = { genre: 'fichier' }; const INCONNUE = { genre: 'inconnue' };
const joindre = (mots) => ({ texte: mots.map((m) => m.texte).join(' '), script: mots.map((m) => m.script).join(' '), sur: !mots.some((m) => m.variable) });
// "$(pwd)/mvnw" : le dernier segment suffit s'il est écrit en clair.
const nomDe = (mot) => (mot.sous.length ? /[\\/]([\w.@+-]+)$/.exec(mot.script)?.[1].replace(/\.exe$/i, '') || mot.texte : (mot.texte.split(/[\\/]/).at(-1).replace(/\.exe$/i, '') || mot.texte));

class Interprete {
  constructor(etat) { this.etat = etat; this.vers = [TERMINAL]; this.shell = null; } // vers : où va la sortie des commandes en cours

  ouvrirShell() { this.shell = { parent: this.shell }; }

  dansUnShell(action) { const avant = this.shell; this.ouvrirShell(); const resultat = action(); this.shell = avant; return resultat; }

  douter() { this.etat.douteux = true; }
  limiter() { this.etat.depasse = true; this.etat.ouvert = true; this.douter(); }

  // Un petit texte peut en produire un énorme (tube relu par chaque shell d'un groupe) : au-delà du budget, tout s'arrête et
  // decouper() rend ce qui a été compris, avec le doute.
  depenser(cout) {
    this.etat.travail += cout;
    if (this.etat.travail > TRAVAIL_MAX) this.etat.incomplet = true;
    if (this.etat.incomplet) throw new Error('commande trop coûteuse à analyser');
  }

  enregistrer(appel, programme = '') {
    this.depenser(COUT_APPEL + appel.mots.length);
    this.etat.appels.push(Object.defineProperties(appel, { vers: { value: this.vers, writable: true }, programme: { value: programme }, shell: { value: this.shell } }));
  }

  relire(script, entree, niveau) {
    if (niveau >= RELECTURE_MAX) { this.limiter(); return; }
    if (niveau) this.depenser(script.length);
    this.parcourir(new Lecteur(script, this.etat, 0).lireListe(null), entree, niveau + 1);
  }

  // Exécution d'un texte construit par un autre programme : son contenu exact n'est pas garanti.
  relireDouteux(mots, entree, niveau) { this.douter(); if (mots.some((m) => m.variable)) this.etat.autres.push(`eval ${joindre(mots).texte}`); this.relire(joindre(mots).script, entree, niveau); }

  parcourir(noeuds, entree, niveau) {
    const { appels } = this.etat; const ouverts = []; const dehors = this.vers; const { shell } = this;
    const destinations = (n) => [...n.sorties, ...(n.canal ? [n.canal] : n.sorties.some((s) => s !== TERMINAL) ? [] : ouverts.at(-1)?.vers ?? dehors)];
    const versDe = (n) => { const vers = destinations(n); this.depenser(vers.length); return vers; }; // copiées pour chaque commande d'un groupe
    const entreeDe = (n) => {
      if (n.flux?.fichier) return INCONNU;
      if (n.flux) return { texte: n.flux.mot.texte + n.flux.suffixe, script: n.flux.mot.script + n.flux.suffixe, sur: !n.flux.mot.variable };
      if (n.source) return { ...(n.source.debut === undefined ? n.source.sortie ?? INCONNU : this.sortieGroupe(n.source)), tube: true, canal: n.source.canal };
      return ouverts.length ? ouverts.at(-1).entree : entree;
    };
    // affectes : nombre de mots de tête qui sont des affectations.
    const annexes = (n, debut, affectes = 0) => {
      let premier = debut;
      while (appels[premier]?.deplacement) premier += 1; // la redirection revient au programme, pas au `cd` de son préfixe
      if (n.redirections.length) {
        if (appels.length > premier) appels[premier].redirections.push(...n.redirections);
        else this.enregistrer({ mots: [':'], entree: '', entreeInconnue: false, redirections: [...n.redirections], sortie: INCONNU }); // « > f » vide f sans programme
      }
      const { vers } = this; const mots = n.mots ?? []; const declare = DECLARATIONS.has(mots[affectes]?.texte);
      let commune = null; // une même destination pour toutes les substitutions de la commande
      [...mots, ...n.motsLies].forEach((m, k) => {
        if (k >= mots.length) this.etat.autres.push(m.texte);
        if (!m.sous.length) return;
        const variable = k < mots.length && (k < affectes || declare) && AFFECTATION.exec(m.texte)?.[1];
        if (variable) this.vers = [{ genre: 'variable', variable }];
        else if (n.boucle) this.vers = [{ genre: 'boucle', variable: n.boucle }];
        else if (!m.texte.startsWith('>(')) {
          if (!commune) { this.depenser(appels.length - debut); commune = [{ genre: 'substitution', lecteurs: appels.slice(debut).filter((a) => !a.deplacement).map((appel) => ({ appel, xargs: false })) }]; }
          this.vers = commune;
        }
        for (const s of m.sous) this.dansUnShell(() => this.parcourir(s, null, niveau));
        this.vers = vers;
      });
    };
    for (const n of noeuds) {
      if (n.ouvre) { n.ouvre.entree = entreeDe(n.ouvre); n.ouvre.vers = versDe(n.ouvre); n.ouvre.debut = appels.length; n.ouvre.shell = this.shell; ouverts.push(n.ouvre); if (n.ouvre.type === '(') this.ouvrirShell(); }
      else if (n.ferme) { ouverts.pop(); this.shell = n.ferme.shell; n.ferme.fin = appels.length; this.vers = n.ferme.vers; annexes(n.ferme, n.ferme.debut); }
      else {
        const premier = appels.length; const avant = this.shell; let k = 0;
        while (k < n.mots.length && AFFECTATION.exec(n.mots[k].texte)?.[0].length <= n.mots[k].nu) k += 1;
        const mots = n.mots.slice(k);
        for (const { texte, variable } of n.mots.slice(0, k)) {
          if (mots.length) this.etat.affectations.push(texte);
          if (variable || mots.length) this.etat.autres.push(texte);
          else { const [debut, nom] = AFFECTATION.exec(texte); this.etat.valeurs.push({ nom, texte: texte.slice(debut.length) }); }
        }
        this.vers = versDe(n);
        n.sortie = mots.length ? this.executer(mots, entreeDe(n), niveau) : INCONNU;
        this.shell = avant;
        annexes(n, premier, k);
      }
    }
    this.vers = dehors; this.shell = shell;
  }

  // Textes connus des commandes d'un groupe, jamais sûrs : l'ordre, les conditions et les boucles ne sont pas rejoués.
  sortieGroupe(groupe) {
    let texte = ''; let script = '';
    for (let k = groupe.debut; k < groupe.fin; k += 1) { const s = this.etat.appels[k].sortie; this.depenser(s.texte.length); texte += s.texte; script += s.script; }
    const seul = groupe.fin - groupe.debut === 1 ? this.etat.appels[groupe.debut].sortie : INCONNU;
    return { texte, script, sur: false, previsible: seul.sur || seul.previsible };
  }

  emettre(mots, entree, sortie = INCONNU) {
    this.enregistrer({ mots: [nomDe(mots[0]), ...mots.slice(1).map((m) => m.texte)], entree: entree?.texte ?? '', entreeInconnue: Boolean(entree?.tube && !entree.sur && !entree.previsible), redirections: [], sortie }, mots[0].texte);
    entree?.canal?.lecteurs.push({ appel: this.etat.appels.at(-1), xargs: Boolean(entree.xargs) });
    return sortie;
  }

  // Avance jusqu'au programme lancé par un préfixe. Rend null si rien n'est lancé.
  apresPrefixe(mots, debut, nom) {
    const regle = PREFIXES[nom]; const longs = regle.longs ?? {}; const lues = new Map();
    const dans = (liste, option) => (liste ?? '').split(' ').includes(option);
    let i = debut + 1;
    for (; i < mots.length; i += 1) {
      const option = mots[i].texte;
      if (option === '--') { i += 1; break; }
      if (option === '-' && nom === 'env') continue;
      if (!/^-./s.test(option)) break;
      const suivant = (valeur) => { if (valeur) return motSimple(valeur); i += 1; return mots[i]; };
      if (option.startsWith('--') && !(regle.drapeau ?? '').includes('-')) {
        const [, long, valeur] = /^--([^=]*)=?([^]*)$/.exec(option);
        if (dans(longs.inerte, long)) return null;
        if (dans(longs.valeur, long)) lues.set(long, option.includes('=') ? motSimple(valeur) : suivant());
        else { if (!dans(longs.drapeau, long)) this.douter(); lues.set(long, motSimple(valeur)); }
        continue;
      }
      for (let k = 1; k < option.length; k += 1) {
        const lettre = option[k]; const reste = option.slice(k + 1);
        if ((regle.inerte ?? '').includes(lettre)) return null;
        if ((regle.valeur ?? '').includes(lettre)) { lues.set(lettre, suivant(reste)); break; }
        if ((regle.attache ?? '').includes(lettre)) { lues.set(lettre, motSimple(reste)); break; }
        if (!(regle.drapeau ?? '').includes(lettre)) this.douter();
        lues.set(lettre, null);
      }
    }
    if (regle.racine?.some((o) => lues.has(o))) this.douter();
    for (const o of regle.dossier ?? []) {
      if (!lues.has(o)) continue;
      const dossier = lues.get(o);
      if (!dossier || dossier.variable) this.douter();
      else { this.ouvrirShell(); this.enregistrer({ mots: ['cd', dossier.texte], entree: '', entreeInconnue: false, redirections: [], sortie: INCONNU, deplacement: true }); }
    }
    i += regle.positionnels ?? 0;
    while (regle.affectations && i < mots.length && AFFECTATION.test(mots[i].texte)) i += 1;
    return { i, lues };
  }

  // Commandes lancées par xargs, une par ligne avec -I. Rend null si l'entrée ou la commande n'est pas connue.
  commandesXargs(mots, debut, lues, entree) {
    if (debut >= mots.length) return null;
    if (!entree?.sur || lues.has('a') || lues.has('arg-file')) { this.douter(); return null; }
    const reste = mots.slice(debut);
    const jeton = lues.get('I')?.texte ?? lues.get('J')?.texte ?? (lues.has('i') || lues.has('replace') ? (lues.get('i') ?? lues.get('replace'))?.texte || '{}' : null);
    const delimiteur = lues.get('d') ?? lues.get('delimiter');
    const separateur = delimiteur ? decoder(delimiteur.texte) : (lues.has('0') || lues.has('null')) && '\0';
    const nettoyer = (x) => (separateur ? x : x.replace(/['"\\]/g, '')).trim();
    this.depenser(entree.texte.length);
    const elements = entree.texte.split(separateur || (jeton ? '\n' : /\s+/)).map(nettoyer).filter(Boolean);
    if (!jeton) return [[...reste, ...elements.map((x) => motSimple(x))]];
    const remplacer = (texte, x) => { const morceaux = texte.split(jeton); this.depenser(texte.length + morceaux.length * x.length); return morceaux.join(x); };
    return elements.map((x) => reste.map((m) => ({ ...m, texte: remplacer(m.texte, x), script: remplacer(m.script, x) })));
  }

  executer(motsRecus, entreeRecue, niveau) {
    let entree = entreeRecue; let mots = motsRecus; let i = 0; let nom;
    for (;;) {
      nom = nomDe(mots[i]).toLowerCase();
      if (!Object.hasOwn(PREFIXES, nom)) break;
      const suite = this.apresPrefixe(mots, i, nom);
      if (suite?.i > i + 1) this.etat.autres.push(joindre(mots.slice(i + 1, suite.i)).texte);
      if (suite && PREFIXES[nom].affectations) for (let k = i + 1; k < suite.i; k += 1) if (AFFECTATION.test(mots[k]?.texte)) this.etat.affectations.push(mots[k].texte);
      if (nom === 'xargs' && entree) entree = { ...entree, xargs: true };
      const scinde = suite?.lues.get('S') ?? suite?.lues.get('split-string');
      if (nom === 'env' && scinde) { this.relireDouteux([scinde, ...mots.slice(suite.i)], entree, niveau); return INCONNU; }
      const lancees = nom === 'xargs' && suite ? this.commandesXargs(mots, suite.i, suite.lues, entree) : null;
      if (lancees) {
        const consommee = { ...entree, sur: false, tube: false };
        if (lancees.length === 1) return this.executer(lancees[0], consommee, niveau);
        return this.capturer(() => { for (const c of lancees) this.executer(c, consommee, niveau); });
      }
      if (!suite || suite.i >= mots.length) {
        if (suite && ['sudo', 'doas'].includes(nom)) this.douter(); // sudo -s lit ses commandes sur l'entrée
        return this.emettre(mots.slice(i), entree);
      }
      i = suite.i;
    }
    mots = i ? mots.slice(i) : mots;
    const [programme, ...args] = mots;
    if (programme.variable || programme.liste || programme.texte.includes('{}') || (programme.motif && !['[', '[['].includes(programme.texte))) this.douter();
    if (SHELLS.has(nom)) return this.executerShell(nom, mots, args, entree, niveau);
    if (nom === 'eval' && args.length) return this.capturer(() => this.relireDouteux(args, entree, niveau));
    if (nom === 'trap') {
      const action = args.find((a) => a.texte !== '--');
      if (args.length < 2 || !action || /^(-.*)?$/.test(action.texte)) return this.emettre(mots, entree);
      if (action.variable) this.douter();
      return this.capturer(() => this.relire(action.script, null, niveau));
    }
    if (nom === 'cmd' || nom === 'powershell' || nom === 'pwsh') {
      const k = args.findIndex((a) => (nom === 'cmd' ? /^\/+[ckr]$/i : /^[-/]c[a-z]*$/i).test(a.texte));
      if (k >= 0) return this.capturer(() => this.dansUnShell(() => this.relireDouteux(args.slice(k + 1), entree, niveau)));
      this.douter();
    }
    if ((nom === 'source' || nom === '.') && (args[0]?.variable || ENTREE_STANDARD.test(args[0]?.texte))) this.douter();
    if (nom === 'find') return this.executerFind(mots, entree, niveau);
    return this.emettre(mots, entree, this.sortieDe(nom, args, entree));
  }

  capturer(action) {
    const debut = this.etat.appels.length;
    action();
    return this.sortieGroupe({ debut, fin: this.etat.appels.length });
  }

  executerShell(nom, mots, args, entree, niveau) {
    const zsh = nom === 'zsh'; const connues = zsh ? LETTRES_ZSH : LETTRES_SHELL;
    let script = false; let standard = false; let i = 0;
    let longuePossible = !zsh; // bash accepte « -login » comme « --login », mais seulement avant toute option courte
    for (; i < args.length; i += 1) {
      const option = args[i].texte;
      if (option === '--' || option === '-') { i += 1; break; }
      if (!/^[-+]./s.test(option)) break;
      const longue = option.startsWith('--') ? option.slice(2) : longuePossible && option[0] === '-' && option.slice(1);
      if (longue === 'version' || longue === 'help') return this.emettre(mots, entree);
      if (LONGUES_VALEUR.has(longue)) { i += 1; continue; }
      if (LONGUES_SHELL.has(longue)) continue;
      if (option.startsWith('--')) { this.douter(); continue; }
      longuePossible = false;
      // -o prend un nom d'option : le mot suivant (un par « o », et par « O » sauf pour zsh), ou pour zsh et ksh la fin du même mot.
      const colle = zsh || nom === 'ksh' ? /^([^o]*)o./s.exec(option) : null;
      const lettres = (colle ? colle[1] : option).slice(1);
      if (colle || [...lettres].some((l) => !connues.includes(l))) this.douter();
      if (lettres.includes('c')) script = true;
      if (lettres.includes('s')) standard = true;
      if (!colle) i += lettres.match(zsh ? /o/g : /[oO]/g)?.length ?? 0;
    }
    if (i > args.length) this.douter(); // valeur d'option absente
    const cible = args[i]; const extra = args.slice(i + 1);
    if (script) {
      if (extra.length) this.etat.autres.push(joindre(extra).texte);
      if (!cible) { this.douter(); return this.emettre(mots, entree); }
      if (cible.variable || (extra.length && cible.script.includes('$'))) this.douter();
      return this.capturer(() => this.dansUnShell(() => this.relire(cible.script, entree, niveau)));
    }
    if (cible && !standard && !ENTREE_STANDARD.test(cible.texte)) {
      if (cible.variable) this.douter();
      return this.emettre(mots, entree);
    }
    if (!entree?.sur) { this.douter(); this.emettre(mots, entree); }
    if (entree?.sur && entree.canal) entree.canal.genre = 'inconnue';
    if (entree?.script) return this.capturer(() => this.dansUnShell(() => this.relire(entree.script, null, niveau)));
    return INCONNU;
  }

  executerFind(mots, entree, niveau) {
    this.emettre(mots, entree);
    for (let i = 1; i < mots.length; i += 1) {
      if (!/^-(exec|execdir|ok|okdir)$/.test(mots[i].texte)) continue;
      let fin = i + 1;
      while (fin < mots.length && mots[fin].texte !== ';' && !(mots[fin].texte === '+' && mots[fin - 1].texte === '{}')) fin += 1;
      if (fin === mots.length) this.douter();
      if (niveau >= RELECTURE_MAX) this.limiter(); else if (fin > i + 1) this.executer(mots.slice(i + 1, fin), null, niveau + 1);
      i = fin;
    }
    return INCONNU;
  }

  // Texte écrit sur la sortie par les programmes dont le résultat est prévisible.
  sortieDe(nom, args, entree) {
    if (nom === 'tee' || (nom === 'cat' && args.every((a) => /^-/.test(a.texte)))) return entree ?? INCONNU;
    if (nom === 'echo') {
      let i = 0; let options = '';
      while (i < args.length && /^-[neE]+$/.test(args[i].texte)) { options += args[i].texte; i += 1; }
      const s = joindre(args.slice(i));
      if (options.includes('e')) { s.texte = decoder(s.texte); s.script = decoder(s.script); }
      else if (!options.includes('E') && decoder(s.texte) !== s.texte) s.sur = false; // sh et zsh décodent, bash non
      return { texte: `${s.texte}\n`, script: `${s.script}\n`, sur: s.sur };
    }
    if (nom === 'printf' && args.length) {
      const mots = args[0].texte === '--' ? args.slice(1) : args;
      if (!mots.length || /^-v/.test(mots[0].texte)) return INCONNU;
      const rendre = (champ) => {
        const format = decoder(mots[0][champ]); const valeurs = mots.slice(1).map((m) => m[champ]);
        let sortie = ''; let k = 0; let avant;
        do {
          avant = k;
          this.depenser(format.length);
          sortie += format.replace(/%(?:%|[-+ #0]*[\d*]*(?:\.[\d*]*)?([a-zA-Z]))/g, (brut, type) => {
            if (!type) return '%';
            const v = valeurs[k] ?? ''; k += 1;
            this.depenser(v.length);
            return type === 'b' ? decoder(v) : v;
          });
        } while (k < valeurs.length && k > avant);
        return sortie;
      };
      // Largeurs, précisions et conversions numériques ne sont pas reproduites.
      const simple = !/%(?![%sbd])/.test(mots[0].texte.replaceAll('%%', ''));
      return { texte: rendre('texte'), script: rendre('script'), sur: simple && !mots.some((m) => m.variable) };
    }
    return INCONNU;
  }
}

/**
 * @param {string} texte commande telle que reçue
 * @returns {{ appels: { mots: string[], entree: string, entreeInconnue: boolean, redirections: string[] }[], douteux: boolean, incomplet: boolean }}
 * incomplet : une limite est dépassée, des appels peuvent manquer.
 * Non énumérables : `vers`, `programme` et `shell` sur chaque appel (voir en tête de fichier), et `horsAppels` sur le résultat, ce qui n'est dans les mots d'aucun appel :
 * { ouvert: découpage incertain, autres: textes (heredocs, listes de for, options de préfixe…), valeurs: affectations simples [{ nom, texte }],
 *   affectations: « A=1 » placés devant une commande, aussi présents dans autres }
 */
export function decouper(texte) {
  const etat = { appels: [], douteux: false, incomplet: false, depasse: false, ouvert: false, autres: [], valeurs: [], affectations: [], affectees: new Set(), arithmetiques: 0, travail: 0 };
  try {
    new Interprete(etat).relire(String(texte ?? ''), null, 0);
  } catch {
    etat.douteux = true; etat.ouvert = true; // un garde-fou ne doit jamais tomber en panne sur une commande
  }
  for (const a of etat.appels) {
    delete a.sortie; delete a.deplacement;
    if (etat.ouvert) a.vers = [INCONNUE];
    for (const v of a.vers) if (v.lecteurs?.length === 0) v.genre = 'inconnue';
  }
  const { appels, douteux, ouvert, autres, valeurs, affectations } = etat; const incomplet = etat.incomplet || etat.depasse;
  return Object.defineProperty({ appels, douteux, incomplet }, 'horsAppels', { value: { ouvert, autres, valeurs, affectations } });
}
