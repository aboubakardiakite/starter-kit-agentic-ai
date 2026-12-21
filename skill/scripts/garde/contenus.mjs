// Quels arguments d'un programme désignent des fichiers, et lesquels il peut modifier. Aucun accès disque.
import { INTERPRETES, finOptions, lireGit, parmi } from './programmes.mjs';

// Programmes qui affichent leurs arguments, ou ne regardent que les noms et les droits des fichiers.
const SANS_CONTENU = parmi('echo printf write-output write-host export declare typeset local readonly unset set alias type which where man basename dirname ls dir tree stat test [ [[ realpath readlink du mkdir chmod chown exit return true false kill sleep ps : test-path get-childitem gci');
const TYPE_WINDOWS = /[\\/]/; // « type » affiche un fichier sous Windows, et décrit une commande ailleurs
const GIT_SANS_CONTENU = parmi('check-ignore check-attr ls-files status config');
// Premier argument = motif ou script, pas un fichier. Options suivies d'une valeur qui n'est pas un fichier non plus.
const VALEURS_GREP = parmi('-e -A -B -C -m -g -t -T -d --regexp --glob --type --include --exclude --exclude-dir --max-count');
const FILTRES = {
  ...Object.fromEntries('grep egrep fgrep zgrep rg ag ack select-string findstr'.split(' ').map((n) => [n, VALEURS_GREP])),
  ...Object.fromEntries('sed gsed perl'.split(' ').map((n) => [n, parmi('-e --expression')])),
  ...Object.fromEntries('awk gawk mawk jq yq'.split(' ').map((n) => [n, parmi('-F -v --indent')])),
};
const SCRIPT_DONNE = /^(-e|-f|--regexp|--file|--expression|--from-file)(=|$)|^-[a-zA-Z]*[ef]$/;
// Options dont la valeur est un texte, une exclusion, ou un fichier chargé sans être montré.
const OPTION_TEXTE = /^--(message|title|body|notes|subject|author|grep|format|pretty|trailer|env-file(-if-exists)?|[\w-]*(exclude|ignore)[\w-]*)$/;
const TEXTE_GIT = /^-[a-zA-Z]*m$/;
const TEXTE_GH = parmi('-t -b -n');
const EXCLU_GIT = /^:(!|\^|\(exclude)/;

const sansLien = (t) => (/^(?!file:)\w+:\/\//.test(t) ? [] : [t]);
// Un mot peut contenir un chemin : --file=x, if=x, -fx, @x, hote:x, ./x:/app/x
function morceaux(mot) {
  if (mot.length > 4096) return [];
  const liste = [mot];
  const egal = mot.indexOf('=');
  if (egal > 0) liste.push(mot.slice(egal + 1));
  if (/^-[a-zA-Z]./.test(mot)) liste.push(mot.slice(2));
  for (const m of liste.slice()) { const at = m.lastIndexOf('@'); if (at >= 0) liste.push(m.slice(at + 1)); }
  for (const m of liste.slice()) if (m.includes(':') && !m.includes('://')) liste.push(...m.split(':').slice(0, 6));
  return [...new Set(liste)].filter((m) => m && m !== '-').flatMap(sansLien);
}

// Textes entre guillemets d'un code donné en ligne : node -e "readFileSync('.env')"
const citations = (code) => [...code.slice(0, 50_000).matchAll(/['"`]([^'"`\n]{1,300})['"`]/g)].map((m) => m[1]).slice(0, 200);
const estCode = (mot) => /['"`(]/.test(mot);

// Points de départ de find, et présence d'un filtre autre que le type et la profondeur.
export function lireFind(args) {
  const debut = finOptions(args, () => false);
  let fin = debut;
  while (fin < args.length && !/^[-!(]/.test(args[fin])) fin += 1;
  const explicites = args.slice(debut, fin);
  return { explicites, departs: explicites.length ? explicites : ['.'], filtre: args.some((a) => /^-(i?name|i?path|i?wholename|i?regex|size|empty|newer\w*|[acm]time|[acm]min|perm|user|group)$/.test(a)) };
}

function argumentsFind(args) {
  const { explicites } = lireFind(args);
  if (!args.some((a) => /^-(exec|execdir|ok|okdir|delete|fprint)/.test(a))) return explicites;
  return [...explicites, ...args.filter((a, i) => /^-(i?name|i?path|i?wholename)$/.test(args[i - 1]) && !/^(!|-not)$/.test(args[i - 2]))];
}

// Mots qui peuvent désigner un fichier lu, écrit ou supprimé.
export function fichiersCites(nom, args, entree = '') {
  if (nom === 'type' ? !args.some((a) => TYPE_WINDOWS.test(a) || /^\./.test(a)) : SANS_CONTENU(nom)) return [];
  if (nom === 'find') return argumentsFind(args);
  let suite = args; let filtre = Object.hasOwn(FILTRES, nom) ? FILTRES[nom] : null;
  if (nom === 'git') {
    const { sous, reste } = lireGit(args);
    if (GIT_SANS_CONTENU(sous) || (sous === 'rm' && reste.includes('--cached'))) return [];
    suite = reste;
    if (sous === 'grep') filtre = VALEURS_GREP;
  }
  const interprete = INTERPRETES.test(nom);
  const resultat = interprete ? citations(entree) : [];
  let motifAttendu = Boolean(filtre) && !suite.some((a) => SCRIPT_DONNE.test(a));
  for (let i = 0; i < suite.length; i += 1) {
    const a = suite[i];
    if (a.startsWith('-') && a !== '-') {
      const [option] = a.split('=', 1);
      if (OPTION_TEXTE.test(option)) { if (!a.includes('=')) i += 1; continue; }
      if (filtre?.(a) || (nom === 'git' && TEXTE_GIT.test(a)) || (/^(gh|glab)$/.test(nom) && TEXTE_GH(a))) { i += 1; continue; }
    } else if (motifAttendu) { motifAttendu = false; if (nom !== 'perl' || estCode(a)) continue; }
    if (nom === 'git' && EXCLU_GIT.test(a)) continue;
    resultat.push(...(interprete && estCode(a) ? citations(a) : morceaux(a)));
  }
  return resultat;
}

const LECTEURS = parmi('cat less more head tail bat grep egrep fgrep zgrep rg ag ack jq wc file diff cmp sort uniq cut nl tac xxd od hexdump base64 column comm awk gawk mawk md5sum shasum sha1sum sha256sum type get-content gc select-string findstr source . find cd');
const EN_PLACE = /^(-[a-zA-Z]*i|--in-?place)/;
const COPIES = parmi('cp copy copy-item install ln scp rsync');
const DEPLACEMENTS = parmi('mv move move-item ren rename-item');
const GIT_MODIFIE = parmi('checkout restore rm mv clean');
const CODE_MODIFIE = /write|append|unlink|\brm|remove|rename|copy|dump|open\([^)]*,\s*['"][wa]/i;
const nomFinal = (c) => c.split(/[\\/]/).filter(Boolean).at(-1) ?? '';

// Mots désignant des fichiers que le programme peut modifier. Un programme inconnu est supposé modifier ses arguments.
export function fichiersModifies(nom, args, entree = '') {
  if (LECTEURS(nom)) return [];
  if (nom === 'curl') return args.filter((a, i) => /^(-o|--output)$/.test(args[i - 1]));
  if (/^(g?sed|yq|perl)$/.test(nom) && !args.some((a) => EN_PLACE.test(a))) return [];
  if (nom === 'git' && !GIT_MODIFIE(lireGit(args).sous)) return [];
  const positionnels = args.filter((a, i) => !/^-./.test(a) && !OPTION_TEXTE.test(args[i - 1] ?? ''));
  if (COPIES(nom) || DEPLACEMENTS(nom)) {
    const k = args.findIndex((a) => /^(-t|--target-directory)(=|$)/.test(a));
    const cible = k < 0 ? positionnels.at(-1) : args[k].split('=')[1] ?? args[k + 1];
    if (cible === undefined) return [];
    const sources = positionnels.filter((a) => a !== cible);
    return [cible, ...sources.map((s) => `${cible}/${nomFinal(s)}`), ...(DEPLACEMENTS(nom) ? sources : [])];
  }
  if (INTERPRETES.test(nom) && nom !== 'perl') {
    const code = [...args.filter(estCode), entree].filter((c) => CODE_MODIFIE.test(c)).flatMap(citations);
    return [...code, ...positionnels.filter((a) => !estCode(a)).slice(1)];
  }
  return fichiersCites(nom, args);
}
export const deplaceSesSources = DEPLACEMENTS;
