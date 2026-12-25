import type { EngineInterface } from 'claude-code'

import { mots, norm } from './recherche'
import type { Entree } from './recherche'

// La recommandation, calculée sur place : aucun modèle, aucun token. Chaque mot du message pèse
// d'autant plus qu'il est rare dans la liste des skills et agents ; ses synonymes comptent un peu
// moins, et les mots de la conversation moins encore : ils départagent, ou décident si le message est vague.
// ponytail: des mots, pas du sens. Un message sans aucun mot connu ne donne rien ; ajouter une ligne à THEMES.

export type Conseil = Entree & { pourquoi: string }

const MAX_CONSEILS = 3
const SEUIL = 6.5
/** Ce qui fait d'un message sans sujet une demande, et pas une réponse (« oui », « c'est bon »). */
const COURT = 60
const DEMANDE = /\b(aide|prepare|commence|avance|continue|fais|cree|ecris|corrige|ameliore|reprends|comment)/
/** Un conseil bien moins bon que le premier n'aide pas : on le tait. */
const PART_DU_PREMIER = 0.5
const SYNONYME = 0.7
const CONVERSATION = 0.35

/** Mots trop courants pour dire de quoi parle un message. */
const CREUX = new Set(racines(`
  aide aider aimerais vais veux veut voudrais peux peut pouvoir dois doit faut falloir faire fait faites avoir avait etre etait sont suis soit sera
  mettre mets mis prendre prends donner donne dire dit voir vois savoir sais comment pourquoi quand quel quelle quels quelles quoi dont donc alors
  aussi encore toujours jamais deja bien bon bonne mieux tres trop peu beaucoup plusieurs autre autres meme chaque toute toutes rien chose choses truc trucs
  merci stp bonjour salut oui non okay voila juste apres avant pendant depuis entre sans sous vers chez contre ainsi comme mais car sinon
  leur leurs notre nos votre vos elle elles nous vous ils lui eux cela celui celle ceux ici maintenant demain hier aujourd hui jour jours semaine fois
  petit petite grand grande nouveau nouvelle premier premiere deux trois quatre cinq dernier derniere partie besoin envie essaie essayer commencer continue continuer
  utilise utiliser utilisation partir passer passe reste rester aller arrive arriver marche marcher ajoute ajouter change changer enleve enlever
  claude code skill skills agent agents seulement partout this that from have what want need make help your you are can will would should please just into about
  complete complet travail projet fichier fichiers dossier message texte partie parties emma`))

/** À gauche ce que l'on tape, à droite les mots des descriptions. Un groupe par ligne. */
const THEMES: [string, string][] = [
  ['plante planter crash casse bug bugs erreur erreurs debugue marche pas bloque', 'bug debogage diagnostic debugging'],
  ['lent lente rame lenteur', 'lenteur diagnostic'],
  ['diapo diapos diaporama powerpoint ppt slides expose oral soutenance pitch', 'slides presentation soutenance oral'],
  ['partiel partiels examen examens reviser revision revisions fiche fiches td controle quiz', 'partiel revision fiche cours'],
  ['stage alternance entreprise entreprises recruteur candidature postuler', 'alternance stage entreprise candidature'],
  ['linkedin post tiktok threads script', 'linkedin reels contenu reseaux'],
  ['chapitre scene roman histoire fanfic fanfiction personnage personnages dialogue recit', 'fiction chapitre scene'],
  ['contradiction incoherence coherence canon', 'continuite canon'],
  ['jeu jeux gameplay niveau joueur godot unity', 'jeu moteur godot'],
  ['sprite pixel pixels', 'pixel sprites'],
  ['icone icones favicon embleme', 'logo favicon icone'],
  ['rgpd cookies cookie confidentialite legal loi mentions', 'rgpd cookies conformite'],
  ['securite faille failles piratage vulnerabilite', 'durcir securite hardening'],
  ['site page landing portfolio accueil', 'web page site'],
  ['interface ecran ecrans bouton boutons ui ux', 'interface ecrans ux'],
  ['moche generique banal palette couleurs police polices', 'styles palette design'],
  ['animation animations transition', 'animation'],
  ['video videos reel reels youtube', 'video reel'],
  ['commit commits branche push versionner changelog', 'commits branches git'],
  ['conflit conflits merge rebase', 'conflit fusion merge'],
  ['simplifier nettoyer refactoriser refactor lisible', 'simplification clair'],
  ['chercher cherche recherche renseigne documente sources enquete', 'enqueter sources research'],
  ['doc documentation bibliotheque librairie', 'doc officielle bibliotheque'],
  ['business vendre argent client clients rentable prix', 'business faisabilite'],
  ['pdf epub livre', 'pdf epub'],
  ['obsidian', 'obsidian note coffre'],
  ['discord communaute forum', 'communaute discord'],
  ['accessibilite', 'accessibilite'],
  ['mockup maquette', 'maquette image'],
  ['webinaire live soustitres vtt transcription', 'live webinaire transcription'],
  ['marque branding charte', 'marque identite'],
  ['cloner clone copier reproduire refaire', 'clone replica'],
  ['humain robot sonne reecris reecrire reformule', 'humanizer tics'],
  ['verifie verifier verification fini finir termine oublie', 'verifie preuve'],
]

/** Mots d'un texte réduits à leur racine : « réviser », « révision » et « révisions » se valent. */
function racines(t: string): string[] { return mots(t).map(racine) }
function racine(m: string): string {
  const s = m.replace(/(issements?|ations?|ements?|ions?|euses?|eurs?|antes?|ants?|ees?|ing|er|ez|ir|re|es|e|s)$/, '')
  return s.length >= 4 ? s : m.length > 4 ? m.replace(/[es]+$/, '') : m
}

const synonymes = new Map<string, Set<string>>()
for (const [gauche, droite] of THEMES) {
  for (const g of racines(gauche)) {
    const s = synonymes.get(g) ?? new Set<string>()
    for (const d of racines(droite)) if (d !== g) s.add(d)
    synonymes.set(g, s)
  }
}

/** Mots de THEMES ou de noms de skills qui servent aussi à tout autre chose : il en faut deux. */
const FAIBLES = new Set(racines(`
  verifie verifier verification fini finir termine oublie cherche chercher recherche regarde regarder lisible nettoyer ecran ecrans bouton boutons
  note notes page site accueil erreur erreurs marche bloque lent niveau joueur scene histoire dialogue personnage client clients argent prix post script controle
  couleurs police copier refaire reproduire live canon cours court guide using systeme test build launch image effects design loi personnages
  mentions sources doc bibliotheque transition humain robot entreprise entreprises push branche marque interface td version workflow plan writing driven development review`))

/** « en cours », « au cours de » : rien à voir avec les études. */
const nettoie = (t: string) => t.replace(/\b(en|au) cours\b/gi, ' ')

type Fiche = { e: Entree; poids: Map<string, number>; nom: Set<string> }

const fiche = (e: Entree): Fiche => {
  const poids = new Map<string, number>()
  const note = (t: string, p: number) => { for (const r of racines(t)) if (!CREUX.has(r)) poids.set(r, Math.max(p, poids.get(r) ?? 0)) }
  note(e.usage, 1)
  note(e.quand, 1.5)
  note(e.nom.replace(/[-:]/g, ' '), 2.5)
  return { e, poids, nom: new Set(racines(e.nom.replace(/[-:]/g, ' '))) }
}

/** Retiré du PC, ou simple ligne du catalogue qui n'est pas un skill : rien à lancer. */
const lancable = (e: Entree) => e.commande || (e.ou !== '' && !/retire|desinstalle/.test(norm(`${e.quand} ${e.ou}`)))

let conversation: string | null = null
export const oublierConversation = () => { conversation = null }

/** Les cinq derniers messages de la personne, relus une fois par tour. */
export async function lireConversation($: EngineInterface): Promise<string> {
  if (conversation === null) {
    const m = await $.session.messages({ last: 40 })
    conversation = 'deny' in m ? '' : m.filter(x => x.role === 'user' && x.text.trim()).slice(-5).map(x => x.text.slice(0, 300)).join('\n')
  }
  return conversation
}

/** Le message sans la commande ou l'agent déjà écrit devant. */
export const sansTete = (t: string) => t.trim().replace(/^(\/\S+|utilise (l'agent|le skill) \S+)\s*/, '')

export function recommander(liste: readonly Entree[], brouillon: string, conversation: string): Conseil[] {
  const message = sansTete(brouillon)
  if (message.length < 12) return []
  const mis = new Set(norm(brouillon).match(/\/\S+|utilise (l'agent|le skill) \S+/g)?.map(m => m.replace(/^\/|^.* /, '')))
  const fiches = liste.filter(e => lancable(e) && !mis.has(norm(e.nom))).map(fiche)
  const rarete = (r: string) => {
    const n = fiches.filter(f => f.poids.has(r)).length
    // De 0 à 4,5 quelle que soit la longueur de la liste : le seuil vaut pour 5 skills comme pour 100.
    return n ? 4.5 * Math.log(1 + fiches.length / n) / Math.log(1 + fiches.length) : 0
  }

  // Les mots d'un texte qui mènent à cette fiche : par un thème, ou par son nom.
  const menantsDe = (texte: string, { poids, nom }: Fiche) => [...new Set(mots(nettoie(texte)).map(racine))].filter(r =>
    !CREUX.has(r) && (synonymes.has(r) || nom.has(r)) && [r, ...(synonymes.get(r) ?? [])].some(x => poids.has(x)))
  // racine cherchée → son poids, et le mot de la personne qui l'a amenée
  const cherches = new Map<string, { p: number; mot: string; ici: boolean }>()
  const ajoute = (texte: string, facteur: number, ici: boolean) => {
    for (const mot of mots(nettoie(texte))) {
      const r = racine(mot)
      if (CREUX.has(r)) continue
      for (const [x, p] of [[r, facteur] as const, ...[...(synonymes.get(r) ?? [])].map(s => [s, facteur * SYNONYME] as const)]) {
        if (p > (cherches.get(x)?.p ?? 0)) cherches.set(x, { p, mot, ici })
      }
    }
  }
  ajoute(message, 1, true)
  ajoute(conversation, CONVERSATION, false)

  const noter = (ici: boolean) => fiches.map(f => {
    const { e, poids } = f
    const parMot = new Map<string, { s: number; ici: boolean }>()
    for (const [r, c] of cherches) {
      const v = (poids.get(r) ?? 0) * c.p * (poids.has(r) ? rarete(r) : 0)
      if (v) parMot.set(c.mot, { s: (parMot.get(c.mot)?.s ?? 0) + v, ici: c.ici })
    }
    // Un mot rare par hasard (« laisse », « attend ») ne suffit pas : il faut un mot qui mène quelque part,
    // ou deux s'ils sont ambigus.
    const menants = menantsDe(ici ? message : conversation, f)
    const sur = menants.length > 1 || menants.some(m => !FAIBLES.has(m))
    // Quatre mots au plus : un long texte ne gagne pas à l'usure.
    const s = [...parMot.values()].map(v => v.s).sort((a, b) => b - a).slice(0, 4).reduce((a, b) => a + b, 0)
    return { e, parMot, s: sur ? s : 0 }
  }).filter(x => x.s >= SEUIL).sort((a, b) => b.s - a.s || a.e.nom.localeCompare(b.e.nom))
  let notes = noter(true)
  // Demande vague (« aide-moi à préparer demain ») : la conversation dit de quoi il s'agit.
  if (!notes.length && message.length < COURT && DEMANDE.test(norm(message))) { ajoute(conversation, 1, false); notes = noter(false) }

  return notes.filter(x => x.s >= (notes[0]?.s ?? 0) * PART_DU_PREMIER).slice(0, MAX_CONSEILS).map(({ e, parMot }) => {
    const tri = [...parMot].sort((a, b) => b[1].s - a[1].s)
    const cite = (ici: boolean) => tri.filter(([, v]) => v.ici === ici).slice(0, 3).map(([m]) => `« ${m} »`).join(', ')
    const pourquoi = cite(true) ? `ton message : ${cite(true)}` : `la conversation : ${cite(false)}`
    return { ...e, pourquoi }
  })
}
