/** Une limite d'usage : laquelle, combien est utilisé (0 à 100), quand elle se remet à zéro. */
export type Window = { kind: string; percentUsed: number; resetsAt?: string }

/**
 * Le cache au dernier passage : heure de la dernière requête (ms), taille du contexte que la
 * prochaine requête renvoie, fenêtre du modèle, modèle.
 */
export type CacheFacts = { lastAt: number; tokens: number; window: number; model: string | null }

/** La carte du cache ouverte ou non, retenu seulement pour l'état (chaud ou froid) où c'est choisi. */
export type Fold = { mode: 'warm' | 'cold'; open: boolean }

/** Où en est la compaction demandée depuis la bande, et la phrase à afficher. */
export type Compaction = { etat: 'cours' | 'fait' | 'echec'; texte: string }

/** Un skill ou un agent conseillé, et pourquoi. */
export type Conseil = { nom: string; type: 'skill' | 'agent'; pourquoi: string }

/** Le conseil du modèle pour un message : le message analysé, où ça en est, ce qui est conseillé. */
export type Recommandation = { pour: string; etat: 'cours' | 'fait' | 'echec'; choix: Conseil[] }

declare module 'claude-code' {
  interface PluginState {
    'barre-emma': {
      windows: Window[]
      cache: CacheFacts | null
      fold: Fold | null
      compaction: Compaction | null
      query: string
      draft: string
      reco: Recommandation | null
      isHidden: boolean
      vidages: number
    }
  }
}
