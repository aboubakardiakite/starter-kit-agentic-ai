// Correspondance des motifs de la politique. Aucun accès disque.

// Motif relatif à la racine : `*` = un segment, `**` = plusieurs. Un dossier couvre son contenu.
export function correspond(motif, chemin) {
  const re = motif.replace(/^\.\//, '').replace(/\/$/, '').split(/(\*\*\/|\*\*|\*)/).map((m) => (
    m === '**/' ? '(?:.*/)?' : m === '**' ? '.*' : m === '*' ? '[^/]*' : m.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  )).join('');
  return new RegExp(`^${re}(/.*)?$`).test(chemin);
}

// Motif sur un texte entier, `*` = n'importe quoi. « npm publish * » couvre aussi « npm publish ».
export function correspondTexte(motif, texte) {
  if (motif.endsWith(' *') && texte === motif.slice(0, -2)) return true;
  const milieu = motif.split('*');
  if (milieu.length === 1) return motif === texte;
  const debut = milieu.shift(); const fin = milieu.pop();
  if (!texte.startsWith(debut) || !texte.endsWith(fin)) return false;
  let i = debut.length;
  for (const m of milieu) {
    const j = texte.indexOf(m, i);
    if (j < 0) return false;
    i = j + m.length;
  }
  return i <= texte.length - fin.length;
}
