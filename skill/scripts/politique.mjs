// Politique de garde-fous : migration de la configuration et correspondance des chemins. Aucun accès disque.
export const NIVEAUX = ['bloquer', 'demander', 'autoriser'];

const VIDE = () => ({ familles: {}, chemins: [], commandes: [], mcpLecture: [], parOutil: {} });

// Configuration version 1 ou 2 → version 2, sans modifier l'original. Relancer la migration ne change rien.
export function migrer(config) {
  const { interdits = [], ...reste } = config;
  const chemins = [...(reste.gardeFous?.chemins ?? [])];
  if (!reste.version || reste.version < 2) for (const motif of interdits) if (!chemins.some((c) => c.motif === motif)) chemins.push({ motif, niveau: 'bloquer' });
  return { ...reste, version: 2, secretsIgnores: reste.secretsIgnores ?? [], gardeFous: { ...VIDE(), ...reste.gardeFous, chemins } };
}

// Motif relatif à la racine : `*` = un segment, `**` = plusieurs. Un dossier couvre son contenu.
export function correspond(motif, chemin) {
  const re = motif.replace(/^\.\//, '').replace(/\/$/, '').split(/(\*\*\/|\*\*|\*)/).map((m) => (
    m === '**/' ? '(?:.*/)?' : m === '**' ? '.*' : m === '*' ? '[^/]*' : m.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  )).join('');
  return new RegExp(`^${re}(/.*)?$`).test(chemin);
}

export const cheminsBloques = (gardeFous) => gardeFous.chemins.filter((c) => c.niveau === 'bloquer').map((c) => c.motif);

export const secretProtege = (gardeFous, chemin) => gardeFous.familles.secrets === 'bloquer' || cheminsBloques(gardeFous).some((m) => correspond(m, chemin));

// Secrets trouvés par le scan, ni protégés ni ignorés volontairement.
export const secretsExposes = (config, scan) => scan.secrets.filter((s) => !config.secretsIgnores.includes(s) && !secretProtege(config.gardeFous, s));
