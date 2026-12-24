// Les calculs propres à barre-emma. Purs : rien ici ne touche au moteur.

/** La limite de 5 h dure 5 h ; sous 10 min de recul, le rythme ne veut encore rien dire. */
const FENETRE_MS = 5 * 3600_000
const RECUL_MS = 10 * 60_000

export const VERT = '#7fa86a'
export const AMBRE = '#f5a623'
export const ROUGE = '#cc6363'

export const COMPACTER_DES = 70
export const GARDE_TOKENS = 100_000

/** Vert sous 60 %, orange sous 85 %, rouge au-delà. */
export const couleurContexte = (pct: number): string => (pct < 60 ? VERT : pct < 85 ? AMBRE : ROUGE)

/** 1 h 20, 35 min. */
export const duree = (ms: number): string => {
  const min = Math.max(1, Math.round(ms / 60_000))
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`
}

/** 180 k, 1,2 M. */
export const milliers = (n: number): string =>
  n >= 999_500 ? `${String(Number((n / 1e6).toFixed(1))).replace('.', ',')} M` : `${Math.round(n / 1000)} k`

/**
 * Dans combien de temps la limite de 5 h sera atteinte au rythme moyen depuis le début de la
 * fenêtre, ou null si elle se remet à zéro avant (ou si on ne peut pas encore le dire).
 */
export const projection = (percentUsed: number, resetsAt: string | undefined, now: number): number | null => {
  const fin = Date.parse(resetsAt ?? '')
  const ecoule = now - (fin - FENETRE_MS)
  if (Number.isNaN(fin) || fin <= now || ecoule < RECUL_MS || percentUsed <= 0 || percentUsed >= 100) return null
  const reste = ((100 - percentUsed) * ecoule) / percentUsed
  return now + reste < fin ? reste : null
}

/** Ce qu'on demande au résumé de garder en priorité. */
export const consignes = (brouillon: string): string => {
  const b = brouillon.trim().slice(0, 4000)
  return (
    "Garde en priorité : les décisions prises, les fichiers modifiés (avec leur chemin) et les tâches encore ouvertes." +
    (b ? `\nGarde aussi tout ce qu'il faut pour répondre à mon prochain message, encore en brouillon :\n« ${b} »` : '')
  )
}
