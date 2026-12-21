// Textes montrés dans une raison : courts, sans valeur qui pourrait être une clé.
export const lisible = (texte, max = 60) => { const t = texte.replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max)}…` : t; };
// Nom de fichier seul : ce qui le suit dans le même mot pourrait être une valeur (« .env=… »).
export const nomAffiche = (c) => lisible(/^[\w.*?~[\]-]*/.exec(c.split(/[\\/]/).filter(Boolean).at(-1) ?? '')[0]);
