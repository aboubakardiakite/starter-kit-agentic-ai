// Où finit la sortie d'une commande repérée dans un texte : à l'écran, dans un fichier, dans une recherche ou dans un autre programme.
// Lecture approchée du texte brut : tout ce qui n'est pas reconnu est compté comme transmis à un autre programme. Aucun accès disque.
import { neFaitQueLire } from './contenus.mjs';
import { parmi } from './programmes.mjs';

const echapper = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const REDIRECTION = String.raw`(?:\d*|&)>>?\s*(?:&\d|[^\s;&|()<>"']+|"[^"]*"|'[^']*')`;
const ENTRE_MOTS = String.raw`["']?(?:\s+${REDIRECTION})*\s+["']?`;

// Toutes les écritures d'une commande dans le texte, d'après ses mots.
export const motifCommande = (mots) => new RegExp(`(?<![\\w-])${mots.map(echapper).join(ENTRE_MOTS)}(?![\\w-])["']?`, 'g');

// Substitutions $(…), `…`, <(…) et groupes (…) : [{ type, debut, fin }]. ouvert : guillemet ou parenthèse jamais refermé.
export function lireZones(texte) {
  const zones = []; const pile = [];
  const fermer = (fin) => { const z = pile.pop(); if (z.type !== '"') zones.push({ ...z, fin }); };
  for (let i = 0; i < texte.length; i += 1) {
    const c = texte[i]; const haut = pile.at(-1)?.type;
    if (c === '\\') i += 1;
    else if (c === '`') { if (haut === '`') fermer(i); else pile.push({ type: '`', debut: i }); }
    else if (c === '$' && texte[i + 1] === '(') { pile.push({ type: '$(', debut: i }); i += 1; }
    else if (c === '"') { if (haut === '"') fermer(i); else pile.push({ type: '"', debut: i }); }
    else if (haut === '"') continue;
    else if (c === "'") { const fin = texte.indexOf("'", i + 1); if (fin < 0) return { zones, ouvert: true }; i = fin; }
    else if ((c === '<' || c === '>') && texte[i + 1] === '(') { pile.push({ type: '<(', debut: i }); i += 1; }
    else if (c === '(') pile.push({ type: '(', debut: i });
    else if (c === ')' && haut && haut !== '`') fermer(i);
  }
  return { zones, ouvert: pile.length > 0 };
}

// Fin de l'étape courante d'un tube : prochain | ; & ou fin de ligne hors guillemets et hors parenthèses.
function finEtape(texte, debut) {
  let guillemet = ''; let niveau = 0;
  for (let i = debut; i < texte.length; i += 1) {
    const c = texte[i];
    if (c === '\\' && guillemet !== "'") i += 1;
    else if (guillemet) { if (c === guillemet) guillemet = ''; }
    else if (c === '"' || c === "'") guillemet = c;
    else if (c === '(') niveau += 1;
    else if (c === ')') { if (niveau === 0) return i; niveau -= 1; }
    else if (niveau === 0 && (c === '|' || c === ';' || c === '\n' || (c === '&' && texte[i - 1] !== '>' && texte[i + 1] !== '>'))) return i;
  }
  return texte.length;
}

const AFFICHE_FLUX = parmi('tr column base64 xxd od hexdump rev fold fmt tee');
const CHERCHE = parmi('grep egrep fgrep zgrep rg ag ack wc ls stat file basename dirname du');
const OPTIONS_XARGS = /^(?:\s+(?:-[nPLIsd]\s*[^\s-]\S*|--?[\w-]+(?:=\S+)?))*\s+(?:\S*\/)?([\w.-]+)/;
const FERMETURE = /(?<![\w$-])(?:\}|done|fi|esac)(?![\w-])/g;
const SAUT = new RegExp(String.raw`(?:["'\s]*${REDIRECTION})*["' \t]*`, 'y');
const ETAPES_MAX = 20;

const affiche = (nom, reste) => AFFICHE_FLUX(nom) || (/^[gm]?awk$/.test(nom) ? !/system|getline|\|/.test(reste) : neFaitQueLire(nom, reste.split(/\s+/).filter(Boolean)));

/**
 * Destinations de la sortie d'une commande qui finit à `fin`.
 * genre : 'affichage' (écran ou fichier), 'programme', ou 'substitution' ; montre : un programme d'affichage a pu l'écrire en route ;
 * compte : seul un nombre ou une réponse en sort (wc, grep -q) ; recherche : xargs l'a donnée à un programme de recherche.
 */
export function destination(texte, { zones }, debut, fin) {
  const vu = { genre: 'affichage', montre: false, compte: false, recherche: false };
  let position = fin;
  for (let n = 0; n < ETAPES_MAX; n += 1) {
    SAUT.lastIndex = position; const saut = SAUT.exec(texte);
    if (/>/.test(saut[0].replace(/2>\s*(&1|\/dev\/null)/g, ''))) vu.montre ||= !vu.compte; // écrite dans un fichier
    position += saut[0].length;
    if (/^[<>]\s*[>(]/.test(texte.slice(position, position + 4))) return { ...vu, genre: 'programme' };
    if (texte[position] === '|' && texte[position + 1] !== '|') {
      const nomLu = /^\|&?\s*(?:[\w./-]*\/)?([\w.[-]+)/.exec(texte.slice(position, position + 300));
      const depart = position + 1; position = finEtape(texte, depart + 1);
      if (!nomLu) return { ...vu, genre: 'programme' };
      const nom = nomLu[1].toLowerCase(); const reste = texte.slice(depart - 1 + nomLu[0].length, position);
      if (nom === 'xargs') {
        const lance = OPTIONS_XARGS.exec(reste)?.[1]?.toLowerCase() ?? 'echo';
        if (lance === 'echo' || lance === 'printf') vu.montre = true;
        if (!CHERCHE(lance)) return { ...vu, genre: 'programme' };
        vu.recherche = true;
      } else if (/^(while|until)$/.test(nom)) return { ...vu, montre: true, genre: 'programme' };
      else if (!affiche(nom, reste)) return { ...vu, genre: 'programme' };
      else if (nom === 'tee') vu.montre ||= !vu.compte;
      else if (nom === 'wc' || (CHERCHE(nom) && /(^|\s)-[a-zA-Z]*[cq]/.test(reste))) vu.compte = true;
      continue;
    }
    // La commande est finie : sa sortie est celle du groupe ou de la boucle qui la contient.
    const zone = zones.filter((z) => z.debut < debut && z.fin >= position).sort((a, b) => b.debut - a.debut)[0];
    const limite = zone?.fin ?? texte.length;
    FERMETURE.lastIndex = position; let bloc = null;
    for (let m = FERMETURE.exec(texte); m && m.index < limite; m = FERMETURE.exec(texte)) {
      SAUT.lastIndex = m.index + m[0].length; const apres = m.index + m[0].length + SAUT.exec(texte)[0].length;
      if (texte[apres] === '|' && texte[apres + 1] !== '|') { bloc = m.index + m[0].length; break; }
    }
    if (bloc !== null) { position = bloc; continue; }
    if (!zone) return vu;
    if (zone.type !== '(') return { ...vu, montre: vu.montre || zone.type === '<(', genre: 'substitution' };
    position = zone.fin + 1; debut = zone.debut;
  }
  return { ...vu, genre: 'programme' };
}
