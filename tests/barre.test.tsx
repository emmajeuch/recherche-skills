import { expect, mock, test } from 'claude-code/testing'

import { extrait, lireChoix } from '../hooks/recommandation'
import { consignes, couleurContexte, duree, milliers, projection } from '../hooks/calculs'

type Corps = Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>
type Moteur = Parameters<Corps>[0]
type Hooks = Parameters<Corps>[1]

const NOW = Date.parse('2098-12-31T22:00:00Z')
const MIN = 60_000
const dans = (ms: number) => new Date(NOW + ms).toISOString()
const CALME = [
  { kind: 'five_hour', percentUsed: 18, resetsAt: dans(209 * MIN) }, // 18 % en 1 h 31 : pas de blocage
  { kind: 'seven_day', percentUsed: 1 },
]
const PROPS = {
  hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 80,
  scroll: { offset: 0, bodyRows: 12 }, view: {},
} as const
const BANDE = { plugin: 'barre-emma', component: 'AbovePrompt', props: PROPS } as const
const TIEDE = 18 * 60 // 18 min
const FROID = (3 * 24 + 9) * 3600 // 3 j 9 h

const CATALOGUE = [
  '| Skill | À quoi il sert | Quand s\'en servir | Où il marche |',
  '|---|---|---|---|',
  '| [[skills/eu-web-compliance\\|eu-web-compliance]] | Conformité RGPD et cookies d\'un site | Avant de publier un site | Partout |',
  '| [[skills/systematic-debugging\\|systematic-debugging]] | Trouver la cause d\'un bug avant de corriger | Quand ça casse | Partout |',
].join('\n')
const AGENTS = '| Agent | À quoi il sert | Quand s\'en servir |\n|---|---|---|\n| [[agents/cours\\|cours]] | Fiches et révisions à partir des supports | « j\'ai un partiel » |'
const OPTS = { options: { skills_catalogue: 'C:/cat/skills.md', agents_catalogue: 'C:/cat/agents.md' } }
const fwd = (p: string) => p.split(String.fromCharCode(92)).join('/')

type Reglage = {
  limites?: { kind: string; percentUsed: number; resetsAt?: string }[]
  reponse?: string
  surfaces?: ('desktop' | 'terminal')[]
  saisie?: boolean
  compact?: () => unknown
  modele?: () => unknown
  brouillon?: string
}

/** Tient lieu de moteur, et garde ce que le mod lui demande. */
function moteur(on: Hooks, r: Reglage = {}) {
  const vu = { remplis: [] as string[], entres: [] as string[], questions: [] as string[], compactes: [] as string[], demandes: [] as string[] }
  mock.store(on)
  const horloge = mock.clock(on, { now: NOW })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('classic.SessionStart', () => ({}))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1_000_000 }, rateLimits: r.limites ?? CALME } }))
  on('session.surfaces', () => ({ value: r.surfaces ?? ['desktop'] }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }) as never)
  on('session.cwd', () => ({ value: 'C:/x' }))
  on('env.get', () => ({ value: 'C:/home' }))
  on('fs.list', () => ({ value: [] }))
  on('fs.read', (_, e) => ({ value: fwd(e.path) === 'C:/cat/skills.md' ? CATALOGUE : fwd(e.path) === 'C:/cat/agents.md' ? AGENTS : '' }))
  on('command.list', () => ({ value: [{ name: 'eu-web-compliance', description: 'EU web law', source: 'user' }, { name: 'superpowers:systematic-debugging', description: 'x', source: 'plugin' }] as never }))
  on('command.register', () => ({ value: undefined }) as never)
  on('prompt.read', () => ({ value: { text: r.brouillon ?? 'mon brouillon', cursor: 0 } }) as never)
  on('prompt.fill', (_, e) => { vu.remplis.push(e.text); return { isFilled: r.saisie ?? true } as never })
  on('prompt.change', (_, e) => ({ text: e.text }) as never)
  on('session.messages', () => ({ value: [{ role: 'user', text: 'je prépare mon partiel de finance', toolUses: [] }, { role: 'assistant', text: 'D\'accord.', toolUses: [] }] }) as never)
  on('model.complete', (_, e) => { vu.demandes.push(`${e.model}|${e.system}|${e.prompt}`); return { value: r.modele?.() ?? { isAnswered: false, reason: 'aborted' } } as never })
  on('prompt.submit', (_, e) => { vu.entres.push(e.text); return { text: e.text } })
  on('session.compact', (_, e) => {
    vu.compactes.push(e.instructions ?? '')
    return (r.compact?.() ?? { messages: [{ role: 'user', text: 'résumé', toolUses: [], toolResults: [] }], tokensBefore: 180_000, tokensAfter: 40_000 }) as never
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const q = (e as unknown as { questions: { question: string }[] }).questions[0]?.question ?? ''
    vu.questions.push(q)
    if (r.reponse === undefined) return { deny: 'fermée' } as never
    return { result: { questions: [], answers: { [q]: r.reponse } } } as never
  })
  return { vu, horloge }
}

async function demarrer($: Moteur, inactif: number | null, tokens = 770_000) {
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  if (inactif !== null) {
    await $.classic.SessionStart({ source: 'resume', seconds_since_last_response: inactif, context_tokens: tokens, model: 'claude-opus-5-5' })
  }
}
const envoyer = ($: Moteur, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false } as never)

// ---------- Calculs ----------

test('projection : bloqué seulement si le rythme atteint la limite avant la remise à zéro', () => {
  // Fenêtre ouverte depuis 2 h, 60 % utilisés : encore 1 h 20 à ce rythme, remise à zéro dans 3 h.
  expect(duree(projection(60, dans(180 * MIN), NOW) ?? 0)).toBe('1 h 20')
  expect(projection(20, dans(180 * MIN), NOW)).toBeNull() // 8 h de marge
  expect(projection(50, dans(295 * MIN), NOW)).toBeNull() // 5 min de recul
  expect(projection(100, dans(60 * MIN), NOW)).toBeNull()
  expect(projection(0, dans(60 * MIN), NOW)).toBeNull()
  expect(projection(60, dans(-MIN), NOW)).toBeNull()
  expect(projection(60, undefined, NOW)).toBeNull()
  expect(duree(59.6 * MIN)).toBe('1 h 00')
})

test('couleurs du contexte, nombres et consignes', () => {
  expect(new Set([0, 59].map(couleurContexte)).size).toBe(1)
  expect(new Set([60, 84].map(couleurContexte)).size).toBe(1)
  expect(new Set([59, 60, 85].map(couleurContexte)).size).toBe(3)
  expect(milliers(180_000)).toBe('180 k')
  expect(milliers(1_200_000)).toBe('1,2 M')
  expect(milliers(999_900)).toBe('1 M')
  expect(consignes('  ')).not.toContain('brouillon')
  expect(consignes('corrige le menu')).toContain('corrige le menu')
})

// ---------- Ce qui vient de ribbon ----------

test('limites : ce qui reste, 7D avant 5H, sur toutes les largeurs', async ($, on) => {
  moteur(on)
  await demarrer($, null)
  for (const surface of ['terminal', 'desktop'] as const) {
    for (const bodyColumns of [100, 53, 33]) {
      const b = await $.ui.mount({ ...BANDE, surface, props: { ...PROPS, bodyColumns } })
      expect(await b.find({ text: '82% left' })).toBeDefined()
      const tout = JSON.stringify(await b.find({ type: 'Box' }))
      expect(tout.indexOf('7D')).toBeLessThan(tout.indexOf('5H'))
      expect(tout).not.toContain('bloqué')
      expect(await b.find({ key: 'q' })).toBeDefined() // la recherche est dans la même bande
      await b.unmount()
    }
  }
})

test('cache chaud : replié sur le badge ; Hide replie tout, Show rouvre tout', OPTS, async ($, on) => {
  moteur(on)
  await demarrer($, TIEDE)
  const b = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  expect((await b.findAll({ type: 'Svg' })).map(s => s.props.alt)).toEqual(['Robo, bobbing', 'WARM'])
  expect(await b.find({ text: ' 42m left' })).toBeDefined()
  expect(await b.find({ key: 'card' })).toBeUndefined()
  expect(await b.find({ key: 'q' })).toBeDefined()
  expect((await b.find({ key: 'bascule' }))?.props.label).toBe('Hide')

  await b.press({ key: 'bascule' })
  expect(await b.find({ key: 'q' })).toBeUndefined()
  expect(await b.find({ key: 'card' })).toBeUndefined()
  expect(await b.find({ text: '82% left' })).toBeDefined()
  expect(await b.find({ text: '77% plein' })).toBeDefined()
  expect((await b.find({ key: 'bascule' }))?.props.label).toBe('Show')

  await b.press({ key: 'bascule' })
  expect(await b.find({ key: 'q' })).toBeDefined()
  expect(await b.find({ key: 'card' })).toBeDefined()
  expect((await b.findAll({ type: 'Button' })).filter(x => x.props.label === 'Hide' || x.props.label === 'Show').length).toBe(1)
  await b.unmount()
})

test('cache froid : la carte et le prix sont ouverts, Hide les replie', async ($, on) => {
  moteur(on)
  await demarrer($, FROID)
  const b = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  expect(JSON.stringify(await b.find({ key: 'card' }))).toContain('Cache cold. Idle 3d 9h. Next message re-caches 770k tokens.')
  await b.press({ key: 'bascule' })
  expect(await b.find({ key: 'card' })).toBeUndefined()
  expect(await b.find({ text: '$6.16' })).toBeDefined()
  await b.unmount()
})

test('terminal : tout en texte, sans dessin', async ($, on) => {
  moteur(on)
  await demarrer($, FROID)
  const b = await $.ui.mount({ ...BANDE, surface: 'terminal' })
  expect(await b.find({ text: ' COLD ' })).toBeDefined()
  expect(await b.find({ text: '$6.16' })).toBeDefined()
  expect(await b.find({ text: '77% plein' })).toBeDefined()
  expect(await b.findAll({ type: 'Svg' })).toEqual([])
  await b.unmount()
})

test('/clear oublie le cache et le contexte', async ($, on) => {
  moteur(on)
  await demarrer($, FROID)
  await $.classic.SessionStart({ source: 'clear' })
  const b = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  expect(await b.findAll({ type: 'Svg' })).toEqual([])
  expect(await b.find({ text: /plein/ })).toBeUndefined()
  await b.unmount()
})

// ---------- Ce qui vient de recherche-skills ----------

test('recherche : skill par commande, agent, synonyme, rien, Effacer', OPTS, async ($, on) => {
  const { vu } = moteur(on)
  const b = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  await b.input({ key: 'q', text: 'RGPD', kind: 'change' })
  await b.press({ key: 'r-skill-eu-web-compliance' })
  await b.input({ key: 'q', text: 'révisions', kind: 'change' })
  await b.press({ key: 'r-agent-cours' })
  await b.input({ key: 'q', text: 'mon code plante', kind: 'change' })
  await b.press({ key: 'r-skill-superpowers:systematic-debugging' })
  expect(vu.remplis).toEqual(['/eu-web-compliance mon brouillon', "utilise l'agent cours mon brouillon", '/superpowers:systematic-debugging mon brouillon'])
  await b.input({ key: 'q', text: 'zzzz', kind: 'change' })
  expect((await b.find({ type: 'Text', text: /Rien pour/ }))?.text).toContain('zzzz')
  await b.press({ key: 'vider' })
  expect(await b.find({ type: 'Text', text: /Rien pour/ })).toBeUndefined()
  expect(await b.find({ key: 'q1' })).toBeDefined()
  await b.unmount()
})

// ---------- Recommandation ----------

const taper = ($: Moteur, text: string) => ($.prompt as unknown as { change: (e: unknown) => Promise<unknown> }).change({ text, origin: { kind: 'composer' } })
const reponse = (texte: string) => () => ({ isAnswered: true, text: texte, usage: {}, model: 'haiku' })
const PRET = 'aide-moi à préparer demain'

test('choix du modèle : seulement ce qui est dans la liste, sans doublon ; illisible : null', () => {
  const liste = ['a', 'b', 'c', 'd'].map(nom => ({ nom, type: 'skill' as const, usage: '', quand: '', ou: '', commande: true }))
  expect(lireChoix('```json\n{"choix":[{"n":1,"pourquoi":"x"},{"n":1,"pourquoi":"y"},{"n":99,"pourquoi":"z"},{"n":"2"},null]}\n```', liste)).toEqual([{ nom: 'b', type: 'skill', pourquoi: 'x' }])
  expect(lireChoix('{"choix":[{"n":0},{"n":1},{"n":2},{"n":3}]}', liste)?.length).toBe(3)
  expect(lireChoix('{"choix":[]}', liste)).toEqual([])
  expect(lireChoix('désolé', liste)).toBeNull()
  expect(lireChoix('{"autre":1}', liste)).toBeNull()
  expect(extrait([{ role: 'user', text: ' ' }, { role: 'user', text: 'a\nb' }])).toBe('Personne : a b')
})

test('recommandation : lit le message et la conversation, et un clic l\'écrit devant le message', OPTS, async ($, on) => {
  const { vu, horloge } = moteur(on, { modele: reponse('{"choix":[{"n":2,"pourquoi":"tu révises la finance"}]}'), brouillon: PRET })
  await demarrer($, null)
  const b = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  await taper($, 'aide-moi à pré')
  await horloge.advance(500)
  await taper($, PRET)
  await horloge.advance(1400)
  expect(vu.demandes).toEqual([]) // pas pendant la frappe
  await horloge.advance(200)
  expect(vu.demandes.length).toBe(1)
  expect(vu.demandes[0]).toContain(PRET)
  expect(vu.demandes[0]).toContain('partiel de finance')
  expect(vu.demandes[0]).toContain('2. agent cours')
  expect(await b.find({ text: /RECOMMANDÉ/ })).toBeDefined()
  expect(await b.find({ text: /tu révises la finance/ })).toBeDefined()
  await b.press({ key: 'r-agent-cours' })
  expect(vu.remplis).toEqual([`utilise l'agent cours ${PRET}`])
  await taper($, `utilise l'agent cours ${PRET}`) // l'écriture de la bande ne relance rien
  await horloge.advance(5000)
  expect(vu.demandes.length).toBe(1)
  expect(await b.find({ text: /RECOMMANDÉ/ })).toBeDefined()
  await taper($, '') // envoyé
  expect(await b.find({ text: /RECOMMANDÉ/ })).toBeUndefined()
  await b.unmount()
})

test('recommandation : rien d\'utile, puis panne : les mots du brouillon prennent le relais', OPTS, async ($, on) => {
  let texte = '{"choix":[]}'
  const { horloge } = moteur(on, { modele: () => reponse(texte)() })
  await demarrer($, null)
  const b = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  await taper($, 'vérifie le RGPD de mon site')
  await horloge.advance(2000)
  expect(await b.find({ text: /Aucun skill/ })).toBeDefined()
  texte = 'panne'
  await taper($, 'le RGPD de ce site, encore')
  await horloge.advance(2000)
  expect(await b.find({ text: /D'après ce que tu écris/ })).toBeDefined()
  expect(await b.find({ key: 'r-skill-eu-web-compliance' })).toBeDefined()
  await b.unmount()
})

test('recommandation : aucun appel pour un message court, une commande, une bande repliée', OPTS, async ($, on) => {
  const { vu, horloge } = moteur(on)
  await demarrer($, null)
  await taper($, 'ok merci')
  await horloge.advance(3000)
  await taper($, '/cours aide-moi à réviser')
  await horloge.advance(3000)
  const b = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  await b.press({ key: 'bascule' })
  await taper($, PRET)
  await horloge.advance(3000)
  expect(vu.demandes).toEqual([])
  await b.unmount()
})

test('recommandation coupée dans les réglages : aucun appel', { options: { ...OPTS.options, recommandations: false } }, async ($, on) => {
  const { vu, horloge } = moteur(on)
  await demarrer($, null)
  await taper($, PRET)
  await horloge.advance(3000)
  expect(vu.demandes).toEqual([])
})

// ---------- Projection et Compacter ----------

test('« bloqué dans » s\'affiche à côté de 5H', async ($, on) => {
  moteur(on, { limites: [{ kind: 'five_hour', percentUsed: 60, resetsAt: dans(180 * MIN) }, { kind: 'seven_day', percentUsed: 1 }] })
  await demarrer($, null)
  for (const bodyColumns of [80, 53, 33]) {
    const b = await $.ui.mount({ ...BANDE, surface: 'desktop', props: { ...PROPS, bodyColumns } })
    expect(await b.find({ text: /bloqué dans ~1 h 20/ })).toBeDefined()
    await b.unmount()
  }
})

test('Compacter : absent sous 70 % et pendant que Claude travaille, sinon garde le brouillon', async ($, on) => {
  const { vu } = moteur(on)
  await demarrer($, TIEDE, 690_000)
  let b = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  expect(await b.find({ key: 'compacter' })).toBeUndefined()
  await b.unmount()
  await demarrer($, TIEDE, 700_000)
  b = await $.ui.mount({ ...BANDE, surface: 'desktop', props: { ...PROPS, isWorking: true } })
  expect(await b.find({ key: 'compacter' })).toBeUndefined()
  await b.unmount()
  b = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  await b.press({ key: 'compacter' })
  expect(vu.compactes.length).toBe(1)
  expect(vu.compactes[0]).toContain('mon brouillon')
  expect(await b.find({ text: 'Compacté : 180 k → 40 k' })).toBeDefined()
  await b.unmount()
})

test('Compacter refusé : la raison s\'affiche et le bouton revient', async ($, on) => {
  moteur(on, { compact: () => ({ skip: 'trop court' }) })
  await demarrer($, TIEDE)
  const b = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  await b.press({ key: 'compacter' })
  expect(await b.find({ text: 'Pas compacté : trop court' })).toBeDefined()
  expect(await b.find({ key: 'compacter' })).toBeDefined()
  await b.unmount()
})

// ---------- Garde-fou du cache froid ----------

test('cache froid, gros contexte : « Envoyer quand même » envoie', async ($, on) => {
  const { vu } = moteur(on, { reponse: 'Envoyer quand même' })
  await demarrer($, FROID)
  await envoyer($, 'bonjour')
  expect(vu.questions.length).toBe(1)
  expect(vu.questions[0]).toContain('770 k tokens')
  expect(vu.entres).toEqual(['bonjour'])
  expect(vu.remplis).toEqual([])
})

test('« Annuler » n\'envoie pas et remet le message dans la saisie', async ($, on) => {
  const { vu, horloge } = moteur(on, { reponse: 'Annuler' })
  await demarrer($, FROID)
  const r = await envoyer($, 'bonjour')
  await horloge.advance(1000)
  expect(r.drop).toBe('Message pas envoyé.')
  expect(vu.entres).toEqual([])
  expect(vu.remplis).toEqual(['bonjour'])
  expect(vu.compactes).toEqual([])
})

test('« Compacter d\'abord » garde le message et compacte pour lui', async ($, on) => {
  const { vu, horloge } = moteur(on, { reponse: "Compacter d'abord" })
  await demarrer($, FROID)
  await envoyer($, 'corrige le menu')
  expect(vu.compactes).toEqual([])
  await horloge.advance(1000)
  expect(vu.entres).toEqual([])
  expect(vu.remplis).toEqual(['corrige le menu'])
  expect(vu.compactes[0]).toContain('corrige le menu')
})

test('question fermée : rien n\'est perdu, le renvoi passe ; saisie absente : le texte est dans la raison', async ($, on) => {
  const { vu } = moteur(on, { saisie: false })
  await demarrer($, FROID)
  const r = await envoyer($, 'bonjour')
  expect(r.drop).toContain('bonjour')
  expect(vu.entres).toEqual([])
  await envoyer($, 'bonjour')
  expect(vu.entres).toEqual(['bonjour'])
  expect(vu.questions.length).toBe(1)
})

test('pas de question : cache chaud, petit contexte, ou personne à l\'écran', async ($, on) => {
  const { vu } = moteur(on, { reponse: 'Annuler' })
  await demarrer($, TIEDE)
  await envoyer($, 'a')
  await demarrer($, FROID, 99_000)
  await envoyer($, 'b')
  expect(vu.entres).toEqual(['a', 'b'])
  expect(vu.questions).toEqual([])
})

test('sans écran : le message passe sans question', async ($, on) => {
  const { vu } = moteur(on, { reponse: 'Annuler', surfaces: [] })
  await demarrer($, FROID)
  await envoyer($, 'a')
  expect(vu.entres).toEqual(['a'])
  expect(vu.questions).toEqual([])
})
