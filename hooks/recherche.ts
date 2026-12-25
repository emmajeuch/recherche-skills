import type { EngineInterface } from 'claude-code'

// La recherche de skills et d'agents, reprise telle quelle du mod recherche-skills 0.2.0.
// Lecture seule, rien en ligne.

// Réglages (userConfig) : deux catalogues Markdown facultatifs, en tableaux « nom | à quoi il sert | quand | où ».
// Sans catalogue de skills, le mod lit le `description` des SKILL.md installés dans ~/.claude/skills.
export type Reglages = { skills: string; agents: string }

export type Entree = { nom: string; type: 'skill' | 'agent'; usage: string; quand: string; ou: string; commande: boolean }

export const norm = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

// « [[dossier/…/x\|x]] » ou « nom (plugin) » → nom
const nomDeCellule = (c: string) => {
  const lien = c.match(/\|([^\]|]+)\]\]/) ?? c.match(/\[\[(?:[^\]]*\/)?([^\]|]+)\]\]/)
  return (lien?.[1] ?? c.replace(/\(.*?\)/g, '')).replace(/[*`]/g, '').trim()
}

export function lireTableaux(md: string, type: Entree['type']): Entree[] {
  const out: Entree[] = []
  for (const ligne of md.split('\n')) {
    if (!ligne.startsWith('|') || /^\|\s*-/.test(ligne)) continue
    const cells = ligne.replace(/\\\|/g, '\u0001').split('|').slice(1, -1).map(c => c.replace(/\u0001/g, '\\|').trim())
    const [c0 = '', c1 = '', c2 = '', c3] = cells
    if (cells.length < 3 || /^(skill|agent|plugin|mod|nom)$/i.test(c0)) continue
    const nom = nomDeCellule(c0)
    if (!nom) continue
    out.push({ nom, type, usage: c1.replace(/\[\[[^\]]*\|([^\]]+)\]\]/g, '$1'), quand: c2, ou: c3 ?? (type === 'agent' ? 'Claude Code' : ''), commande: false })
  }
  return out
}

export function lireEntete(md: string): { nom?: string; description?: string } {
  const m = md.match(/^---\s*\n([\s\S]*?)\n---/)
  if (!m) return {}
  const corps = m[1] ?? ''
  const champ = (k: string) => corps.match(new RegExp(`^${k}:\\s*["']?(.*?)["']?\\s*$`, 'm'))?.[1]
  return { nom: champ('name'), description: champ('description') }
}

const VIDES = new Set(['les', 'des', 'une', 'pour', 'avec', 'dans', 'sur', 'est', 'que', 'qui', 'mon', 'mes', 'ton', 'tes', 'son', 'ses', 'pas', 'fais', 'faire', 'moi', 'toi', 'ca', 'cette', 'ces', 'aux', 'par', 'plus', 'tout', 'tous', 'the', 'and', 'for', 'with', 'use', 'when'])
const SYNONYMES: Record<string, string[]> = {
  plante: ['bug', 'debug', 'debogage', 'diagnostic'], bug: ['debug', 'debogage', 'diagnostic'], erreur: ['bug', 'debug', 'debogage'],
  diapo: ['slides', 'presentation'], oral: ['presentation', 'soutenance'], expose: ['presentation'],
  icone: ['logo', 'favicon'], favicon: ['logo'], cookies: ['rgpd'], loi: ['rgpd', 'droit'],
  video: ['reel', 'effets'], reel: ['video'], revision: ['cours', 'fiche'], partiel: ['cours', 'revision'],
  histoire: ['ecriture', 'continuite'], chapitre: ['ecriture'], site: ['design', 'interface', 'web'], jeu: ['pixel', 'jeu'],
}
export const mots = (t: string) => norm(t).split(/[^a-z0-9]+/).filter(m => m.length >= 3 && !VIDES.has(m))

export function chercher(liste: Entree[], q: string, n: number): Entree[] {
  const base = mots(q)
  if (!base.length) return []
  const cherches = [...new Set([...base, ...base.flatMap(m => SYNONYMES[m] ?? [])])]
  const notes = liste.map(e => {
    const nom = norm(e.nom), dansNom = mots(e.nom.replace(/[-:]/g, ' ')), usage = mots(e.usage), quand = mots(e.quand)
    let s = 0
    for (const m of cherches) {
      const poids = base.includes(m) ? 1 : 0.8
      if (nom === m) s += 8 * poids
      else if (dansNom.some(w => w.startsWith(m))) s += 5 * poids
      if (usage.some(w => w.startsWith(m))) s += 2 * poids
      if (quand.some(w => w.startsWith(m))) s += 1 * poids
    }
    return { e, s }
  })
  return notes.filter(x => x.s >= 2).sort((a, b) => b.s - a.s || a.e.nom.localeCompare(b.e.nom)).slice(0, n).map(x => x.e)
}

let index: Entree[] | null = null
export const oublierIndex = () => { index = null }

async function construire($: EngineInterface, reglages: Reglages): Promise<Entree[]> {
  const parNom = new Map<string, Entree>()
  const ajoute = (e: Entree) => { const k = `${e.type}:${norm(e.nom)}`; if (!parNom.has(k)) parNom.set(k, e) }
  const lire = async (p: string) => { try { return await $.fs.read(p) as unknown as string } catch { return '' } }
  if (reglages.skills) lireTableaux(await lire(reglages.skills), 'skill').forEach(ajoute)
  if (reglages.agents) lireTableaux(await lire(reglages.agents), 'agent').forEach(ajoute)
  const home = String((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '').replace(/\\/g, '/')
  // Pas de catalogue de skills : les skills installés, avec la description de leur SKILL.md.
  if (!reglages.skills && home) {
    let dossiers: { name: string; kind: string }[] = []
    try { dossiers = await $.fs.list(`${home}/.claude/skills`) } catch { /* aucun skill local */ }
    for (const d of dossiers) {
      if (d.kind !== 'dir') continue
      const h = lireEntete(await lire(`${home}/.claude/skills/${d.name}/SKILL.md`))
      if (h.nom || h.description) ajoute({ nom: h.nom ?? d.name, type: 'skill', usage: (h.description ?? '').slice(0, 200), quand: '', ou: '', commande: false })
    }
  }
  const cwd = String(await $.session.cwd()).replace(/\\/g, '/')
  const dossiers: [string, Entree['type'], boolean][] = [
    [`${home}/.claude/agents`, 'agent', false],
    [`${cwd}/.claude/agents`, 'agent', false],
  ]
  for (const [dir, type] of dossiers) {
    let fichiers: { name: string; kind: string }[] = []
    try { fichiers = await $.fs.list(dir) } catch { continue }
    for (const f of fichiers) {
      if (f.kind !== 'file' || !f.name.endsWith('.md')) continue
      const h = lireEntete(await lire(`${dir}/${f.name}`))
      const nom = h.nom ?? f.name.replace(/\.md$/, '')
      // Avec un catalogue d'agents (en français), une description en anglais est remplacée par une mention courte.
      const fr = !reglages.agents || /[éèàùç]|\b(les|des|pour|une)\b/i.test(h.description ?? '')
      ajoute({ nom, type, usage: fr ? (h.description ?? '').slice(0, 160) : 'agent de ce projet (description en anglais)', quand: '', ou: dir.startsWith(cwd) && cwd !== home ? 'ce projet' : 'Claude Code', commande: false })
    }
  }
  // Les descriptions viennent des catalogues ou des SKILL.md ; la liste des commandes dit
  // seulement si le skill s'appelle par /nom, et sous quel nom exact (par ex. superpowers:brainstorming).
  let commandes: { name: string }[] = []
  try { commandes = await $.command.list() } catch { /* sans liste : on écrit le nom seul */ }
  for (const e of parNom.values()) {
    if (e.type !== 'skill') continue
    const n = norm(e.nom)
    const c = commandes.find(c => norm(c.name) === n) ?? commandes.find(c => norm(c.name).endsWith(':' + n))
    if (c) { e.commande = true; e.nom = c.name }
  }
  return [...parNom.values()]
}


export async function obtenir($: EngineInterface, reglages: Reglages): Promise<Entree[]> {
  if (!index) index = await construire($, reglages)
  return index
}

