import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

// Recherche de skills et d'agents au-dessus de la saisie. Lecture seule, rien en ligne.
const query = atom({ plugin: 'recherche-skills', key: 'query' } as const, '')
const draft = atom({ plugin: 'recherche-skills', key: 'draft' } as const, '')
const isHidden = atom({ plugin: 'recherche-skills', key: 'isHidden' } as const, false)
// Change à chaque « Effacer » : le champ est redessiné vide sous une nouvelle clé.
const vidages = atom({ plugin: 'recherche-skills', key: 'vidages' } as const, 0)

// Les couleurs de ribbon, pour que les deux bandes aillent ensemble.
const BG = '#24221c', TEXTE = '#e8e2d2', GRIS = '#8d8775', ORANGE = '#ff6b1a', JAUNE = '#f5a623'

// Réglages (userConfig) : deux catalogues Markdown facultatifs, en tableaux « nom | à quoi il sert | quand | où ».
// Sans catalogue de skills, le mod lit le `description` des SKILL.md installés dans ~/.claude/skills.
type Reglages = { skills: string; agents: string }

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
const mots = (t: string) => norm(t).split(/[^a-z0-9]+/).filter(m => m.length >= 3 && !VIDES.has(m))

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


async function obtenir($: EngineInterface, reglages: Reglages): Promise<Entree[]> {
  if (!index) index = await construire($, reglages)
  return index
}

export const register: Register = (on, options) => {
  const reglages: Reglages = { skills: String(options.skills_catalogue ?? '').trim(), agents: String(options.agents_catalogue ?? '').trim() }

  on('session.start', async ($, e, next) => {
    index = null
    await $.command.register({ name: 'recherche-skills', description: 'Afficher ou masquer la recherche de skills au-dessus de la saisie' })
    return next(e)
  })

  on('command.run', { command: 'recherche-skills' }, async $ => {
    const cache = await read($, isHidden)
    await update($, isHidden, () => !cache)
    index = null
    return { text: cache ? 'Recherche de skills affichée.' : 'Recherche de skills masquée (/recherche-skills pour la remettre).' }
  })

  on('prompt.change', async ($, e, next) => {
    const r = await next(e)
    if (norm(e.text).trim() !== norm(await read($, draft)).trim()) await update($, draft, () => e.text)
    return r
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const dessous = await next(e)
    const { Box, Button, Text, Input } = $.ui.resolve(e)
    if (await read($, isHidden)) {
      return (
        <Box flexDirection="column">
          {dessous}
          <Box flexDirection="row" backgroundColor={BG} paddingX={1} alignItems="center">
            <Text color={TEXTE} bold>SKILLS</Text>
            <Text color={GRIS}> · recherche masquée </Text>
            <Button key="montrer" label="Show" onPress={() => update($, isHidden, () => false)} />
          </Box>
        </Box>
      )
    }
    const liste = await obtenir($, reglages)
    const q = await read($, query)
    const d = await read($, draft)
    const resultats = q.trim() ? chercher(liste, q, 6) : chercher(liste, d, 3)
    const ecrire = (r: Entree) => {
      const texte = r.type === 'agent' ? `utilise l'agent ${r.nom} ` : r.commande ? `/${r.nom} ` : `${r.nom} `
      void $.prompt.fill({ text: texte, mode: 'insert' })
    }
    const largeur = Math.max(30, e.props.bodyColumns - 8)
    const titre = (r: Entree) => (r.type === 'agent' ? `agent ${r.nom}` : r.commande ? `/${r.nom}` : r.nom)
    const enCherche = q.trim().length > 0
    const n = await read($, vidages)
    // Champ non contrôlé : on ne lui renvoie jamais `value`, sinon un redessin en retard
    // remettrait des lettres déjà effacées. « Effacer » le recrée vide sous une autre clé.
    const vider = async () => { await update($, query, () => ''); await update($, vidages, x => x + 1) }
    return (
      <Box flexDirection="column">
        {dessous}
        <Box flexDirection="column" backgroundColor={BG} paddingX={1}>
          <Box flexDirection="row" alignItems="center" gap={1}>
            <Text color={TEXTE} bold>SKILLS</Text>
            <Box width="55%">
              <Input key={n ? `q${n}` : 'q'} placeholder="un mot : RGPD, logo, bug, slides, partiel…" submitLabel="⌕"
                onInput={v => { void update($, query, () => v) }}
                onSubmit={v => { void update($, query, () => v) }} />
            </Box>
            {enCherche ? <Button key="vider" label="Effacer" onPress={vider} /> : null}
            <Button key="masquer" label="Hide" onPress={() => update($, isHidden, () => true)} />
          </Box>
          {!enCherche && !resultats.length ? <Text color={GRIS}>Tape un mot ou une idée · clique sur un résultat pour l'écrire dans ta saisie</Text> : null}
          {!enCherche && resultats.length ? <Text color={GRIS}>D'après ce que tu écris :</Text> : null}
          {enCherche && !resultats.length ? <Text color={JAUNE}>Rien pour « {q.trim()} » · essaie : relire, jeu, cours, site…</Text> : null}
          {resultats.map(r => (
            <Box key={`${r.type}-${r.nom}`} flexDirection="row" gap={1} alignItems="flex-start" marginTop={1}>
              <Box minWidth={24} flexShrink={0}>
                <Button key={`r-${r.type}-${norm(r.nom)}`} label={titre(r)} onPress={() => ecrire(r)} />
              </Box>
              <Box flexDirection="column" flexShrink={1}>
                <Text color={TEXTE} wrap="wrap">
                  <Text color={r.type === 'agent' ? JAUNE : ORANGE} bold>{r.type === 'agent' ? 'AGENT ' : 'SKILL '}</Text>
                  {r.usage.slice(0, largeur * 2)}
                </Text>
                {r.quand ? <Text color={GRIS} wrap="truncate-end">{`quand · ${r.quand}`.slice(0, largeur)}</Text> : null}
              </Box>
            </Box>
          ))}
        </Box>
      </Box>
    )
  })
}
