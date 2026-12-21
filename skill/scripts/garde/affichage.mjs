// Caractères de contrôle, invisibles ou qui changent le sens de lecture, montrés par leur code : <U+202E>. Tabulation et saut de ligne sont gardés.
// Un texte du projet peut venir d'un dépôt cloné : l'utilisateur doit voir exactement ce qu'il contient.
export const visible = (texte) => texte.replace(/[^\P{Cc}\t\n]|[\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}\p{Default_Ignorable_Code_Point}]/gu, (c) => `<U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>`);
// Textes montrés dans une raison : courts, sans valeur qui pourrait être une clé.
export const lisible = (texte, max = 60) => { const t = texte.replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max)}…` : t; };
// Nom de fichier seul : ce qui le suit dans le même mot pourrait être une valeur (« .env=… »).
export const nomAffiche = (c) => lisible(/^[\w.*?~[\]-]*/.exec(c.split(/[\\/]/).filter(Boolean).at(-1) ?? '')[0]);
