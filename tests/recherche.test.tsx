import { expect, test } from 'claude-code/testing'

const BAND = {
  plugin: 'recherche-skills',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 100 },
} as const

const fwd = (p: string) => p.split(String.fromCharCode(92)).join('/')

const OPTS = { options: { skills_catalogue: 'C:/cat/skills.md', agents_catalogue: 'C:/cat/agents.md' } }

const CATALOGUE = [
  '| Skill | À quoi il sert | Quand s\'en servir | Où il marche |',
  '|---|---|---|---|',
  '| [[skills/eu-web-compliance\\|eu-web-compliance]] | Conformité RGPD et cookies d\'un site | Avant de publier un site | Partout |',
  '| [[skills/systematic-debugging\\|systematic-debugging]] | Trouver la cause d\'un bug avant de corriger | Quand ça casse | Partout |',
  '| Superpowers (plugin) | Méthode complète : plan, TDD, débogage | Coder un projet | Claude Code seulement (plugin) |',
].join('\n')

const AGENTS = '| Agent | À quoi il sert | Quand s\'en servir |\n|---|---|---|\n| [[agents/cours\\|cours]] | Fiches et révisions à partir des supports | « j\'ai un partiel » |'

function moteur(on: Parameters<Parameters<typeof test>[1]>[1], remplis: string[]) {
  on('fs.read', (_, e) => ({ value: fwd(e.path) === 'C:/cat/skills.md' ? CATALOGUE : fwd(e.path) === 'C:/cat/agents.md' ? AGENTS : '' }))
  on('fs.list', () => ({ value: [] }))
  on('session.cwd', () => ({ value: 'C:/x' }))
  on('env.get', () => ({ value: 'C:/home' }))
  on('command.list', () => ({ value: [{ name: 'eu-web-compliance', description: 'EU web law', source: 'user' }, { name: 'superpowers:systematic-debugging', description: 'x', source: 'plugin' }] as never }))
  on('prompt.fill', (_, e) => { remplis.push(e.text); return { isFilled: true } as never })
  // Ce que dessine l'engin (ou ribbon) sous la bande.
  on('ui.render', ($, e) => { const { Text } = $.ui.resolve(e); return <Text>dessous</Text> })
}

test('chercher « rgpd » sans accent trouve le skill et écrit sa commande', OPTS, async ($, on) => {
  const remplis: string[] = []
  moteur(on, remplis)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.input({ key: 'q', text: 'RGPD', kind: 'change' })
  await ui.press({ key: 'r-skill-eu-web-compliance' })
  expect(remplis).toEqual(['/eu-web-compliance '])
  await ui.unmount()
})

test('un agent s\'écrit « utilise l\'agent … »', OPTS, async ($, on) => {
  const remplis: string[] = []
  moteur(on, remplis)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.input({ key: 'q', text: 'révisions', kind: 'change' })
  await ui.press({ key: 'r-agent-cours' })
  expect(remplis).toEqual(["utilise l'agent cours "])
  await ui.unmount()
})

test('rien trouvé : un message, aucun bouton de résultat', OPTS, async ($, on) => {
  moteur(on, [])
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.input({ key: 'q', text: 'zzzz', kind: 'change' })
  expect((await ui.find({ type: 'Text', text: /Rien pour/ }))?.text).toContain('zzzz')
  await ui.unmount()
})

test('« mon code plante » trouve le débogage, appelé par son nom de commande', OPTS, async ($, on) => {
  const remplis: string[] = []
  moteur(on, remplis)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.input({ key: 'q', text: 'mon code plante', kind: 'change' })
  await ui.press({ key: 'r-skill-superpowers:systematic-debugging' })
  expect(remplis).toEqual(['/superpowers:systematic-debugging '])
  await ui.unmount()
})

test('« Effacer » vide la recherche et redessine un champ vide', OPTS, async ($, on) => {
  moteur(on, [])
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.input({ key: 'q', text: 'zzzz', kind: 'change' })
  await ui.press({ key: 'vider' })
  expect(await ui.find({ type: 'Text', text: /Rien pour/ })).toBeUndefined()
  await ui.input({ key: 'q1', text: 'rgpd', kind: 'change' })
  expect(await ui.find({ type: 'Button', key: 'r-skill-eu-web-compliance' })).toBeDefined()
  await ui.unmount()
})

test('« Hide » laisse une ligne avec « Show » qui la fait revenir', OPTS, async ($, on) => {
  moteur(on, [])
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'masquer' })
  expect(await ui.find({ type: 'Button', key: 'montrer' })).toBeDefined()
  await ui.press({ key: 'montrer' })
  expect(await ui.find({ type: 'Button', key: 'masquer' })).toBeDefined()
  await ui.unmount()
})

test('sans catalogue : les SKILL.md installés', { options: {} }, async ($, on) => {
  const remplis: string[] = []
  on('fs.read', (_, e) => ({ value: fwd(e.path).endsWith('/skills/pdf-tools/SKILL.md') ? '---\nname: pdf-tools\ndescription: Fusionner et découper des PDF\n---\n' : '' }))
  on('fs.list', (_, e) => ({ value: fwd(e.path).endsWith('/.claude/skills') ? [{ name: 'pdf-tools', kind: 'dir', size: 0, mtimeMs: 0, isLink: false }] : [] } as never))
  on('session.cwd', () => ({ value: 'C:/x' }))
  on('env.get', () => ({ value: 'C:/home' }))
  on('command.list', () => ({ value: [] as never }))
  on('prompt.fill', (_, e) => { remplis.push(e.text); return { isFilled: true } as never })
  on('ui.render', ($, e) => { const { Text } = $.ui.resolve(e); return <Text>dessous</Text> })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.input({ key: 'q', text: 'fusionner pdf', kind: 'change' })
  await ui.press({ key: 'r-skill-pdf-tools' })
  expect(remplis).toEqual(['pdf-tools '])
  await ui.unmount()
})
