import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { CacheFacts, Compaction, Conseil, Fold, Recommandation, Window } from '../types'
import {
  BG, EMPTY, HUE, INK, MUTED, ORANGE, ROBO_SIZE, TEXT, TTL_MIN, TTL_MS, WORD, YELLOW,
  bandPx, cardSvg, chipSvg, costOf, familyOf, fmtIdle, kindOf, mineModel, roboSvg, usd,
} from './cache-art'
import type { CacheView } from './cache-art'
import { AMBRE, COMPACTER_DES, GARDE_TOKENS, ROUGE, VERT, consignes, couleurContexte, duree, milliers, projection } from './calculs'
import { chercher, norm, obtenir, oublierIndex } from './recherche'
import type { Entree, Reglages } from './recherche'
import { MIN_LETTRES, PAUSE_MS, recommander } from './recommandation'

// Une seule bande : ribbon (limites, cache ; par Jay E, MIT), recherche-skills, et quatre ajouts :
// la jauge de contexte avec son bouton Compacter, la projection sur la limite de 5 h, la question
// avant un message envoyé sur un cache froid, et la recommandation de skills et d'agents. Deux appels
// à un modèle : la recommandation (Haiku, à chaque pause dans la frappe) et Compacter (au clic).

const CELLS = 10
const LOW_AT = 15
const TIGHT_CELLS = 6
/** Toutes les combien la bande se redessine : compte à rebours et passage du cache au froid. */
const TICK_MS = 30_000

const windows = atom({ plugin: 'barre-emma', key: 'windows' } as const, [] as Window[])
const cache = atom({ plugin: 'barre-emma', key: 'cache' } as const, null as CacheFacts | null)
const fold = atom({ plugin: 'barre-emma', key: 'fold' } as const, null as Fold | null)
const compaction = atom({ plugin: 'barre-emma', key: 'compaction' } as const, null as Compaction | null)
const query = atom({ plugin: 'barre-emma', key: 'query' } as const, '')
const draft = atom({ plugin: 'barre-emma', key: 'draft' } as const, '')
const reco = atom({ plugin: 'barre-emma', key: 'reco' } as const, null as Recommandation | null)
const isHidden = atom({ plugin: 'barre-emma', key: 'isHidden' } as const, false)
// Change à chaque « Effacer » : le champ est redessiné vide sous une nouvelle clé.
const vidages = atom({ plugin: 'barre-emma', key: 'vidages' } as const, 0)

const NAMES: Record<string, string> = { seven_day: '7D', five_hour: '5H', spend_limit: 'SPEND' }
const ORDER: Record<string, number> = { seven_day: 0, five_hour: 1 }
const COLORS: Record<string, string> = { seven_day: ORANGE, five_hour: YELLOW }

const clean = (list: readonly Window[]): Window[] =>
  list
    .map(w => ({ kind: w.kind, percentUsed: w.percentUsed, resetsAt: w.resetsAt }))
    .sort((a, b) => (ORDER[a.kind] ?? 9) - (ORDER[b.kind] ?? 9))

const dots = (part: number, cells: number): { on: string; off: string } => {
  const n = Math.max(0, Math.min(cells, Math.round((part / 100) * cells)))
  return { on: '●'.repeat(n), off: '·'.repeat(cells - n) }
}

const fmtReset = (iso: string | undefined, now: number): string => {
  if (!iso) return ''
  const ms = Date.parse(iso) - now
  if (Number.isNaN(ms)) return ''
  if (ms <= 0) return 'resetting'
  const mins = Math.round(ms / 60000)
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ${mins % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

/** Ce que lisent les dessins du cache, ou null tant qu'aucune requête n'est connue. */
export const viewOf = (c: CacheFacts | null, now: number): CacheView | null => {
  if (!c || c.lastAt <= 0 || c.tokens <= 0) return null
  const idleMs = Math.max(0, now - c.lastAt)
  return {
    mode: idleMs >= TTL_MS ? 'cold' : 'warm',
    idle: fmtIdle(idleMs),
    idleMin: Math.floor(idleMs / 60000),
    tokens: c.tokens,
    window: c.window,
    mine: familyOf(c.model),
  }
}

const pull = async ($: EngineInterface): Promise<void> => {
  const u = await $.session.usage()
  await update($, windows, () => clean(u.rateLimits))
}

const measure = async ($: EngineInterface, lastAt: number | null, model: string | null): Promise<void> => {
  const u = await $.session.usage()
  const m = model ?? (await $.session.model())
  await update($, cache, c => ({
    lastAt: lastAt ?? c?.lastAt ?? 0,
    tokens: u.context.tokens && u.context.tokens > 0 ? u.context.tokens : (c?.tokens ?? 0),
    window: u.context.window || c?.window || 0,
    model: m || c?.model || null,
  }))
}

/** Compacte entre deux tours, en gardant ce que demande le brouillon, puis dit le résultat. */
const compacter = async ($: EngineInterface, brouillon: string): Promise<void> => {
  if ((await read($, compaction))?.etat === 'cours') return
  const avant = (await read($, cache))?.tokens ?? 0
  await update($, compaction, () => ({ etat: 'cours', texte: 'Compaction en cours…' }))
  let fin: Compaction
  try {
    const r = await $.session.compact({ instructions: consignes(brouillon) })
    if (r.skip !== undefined) fin = { etat: 'echec', texte: `Pas compacté : ${r.skip}` }
    else {
      const de = r.tokensBefore ?? avant
      fin = { etat: 'fait', texte: de && r.tokensAfter ? `Compacté : ${milliers(de)} → ${milliers(r.tokensAfter)}` : 'Compacté' }
    }
  } catch (err) {
    fin = { etat: 'echec', texte: `Pas compacté : ${err instanceof Error ? err.message : String(err)}`.slice(0, 160) }
  }
  await update($, compaction, () => fin)
}

let minuterie: { cancel: () => void } | null = null
let demande: AbortController | null = null

/** Oublie la demande prévue et coupe celle qui court. */
const arreter = (): void => {
  minuterie?.cancel()
  minuterie = null
  demande?.abort()
  demande = null
}

/** Demande un conseil pour ce message et le range, sauf si le message a changé entre-temps. */
const conseiller = async ($: EngineInterface, reglages: Reglages, pour: string): Promise<void> => {
  const moi = new AbortController()
  demande = moi
  const attente: Recommandation = { pour, etat: 'cours', choix: [] }
  await update($, reco, () => attente)
  let choix: Conseil[] | null = null
  try {
    choix = await recommander($, await obtenir($, reglages), pour, moi.signal)
  } catch { /* pas de conseil : la recherche par mots reste */ }
  if (demande !== moi) return
  demande = null
  const fin: Recommandation = { pour, etat: choix ? 'fait' : 'echec', choix: choix ?? [] }
  await update($, reco, () => fin)
}

const ENVOYER = 'Envoyer quand même'
const COMPACTER = "Compacter d'abord"
const ANNULER = 'Annuler'
/** Les commandes qui règlent elles-mêmes la question du cache. */
const SANS_GARDE = new Set(['compact', 'clear'])

export const register: Register = (on, options) => {
  const reglages: Reglages = {
    skills: String(options.skills_catalogue ?? '').trim(),
    agents: String(options.agents_catalogue ?? '').trim(),
  }
  const conseille = options.recommandations !== false
  // Ce que la bande vient d'écrire elle-même dans la saisie : pas un nouveau message à analyser.
  let ecrit: string | null = null

  // Question fermée sans réponse : le même message renvoyé passe sans la reposer.
  let laisserPasser: string | null = null

  on('session.start', async ($, e, next) => {
    oublierIndex()
    await pull($)
    $.clock.every(TICK_MS, () => $.ui.invalidate('ui.render'))
    await $.command.register({ name: 'barre-emma', description: 'Afficher ou replier la bande au-dessus de la saisie' })
    return next(e)
  })

  on('command.run', { command: 'barre-emma' }, async $ => {
    const cachee = await read($, isHidden)
    await update($, isHidden, () => !cachee)
    oublierIndex()
    return { text: cachee ? 'Bande affichée en entier.' : 'Bande repliée (/barre-emma pour la remettre).' }
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) {
      await update($, windows, () => clean(e.rateLimits))
    }
    if (e.changed.includes('context') && e.context.tokens && e.context.tokens > 0) {
      const tokens = e.context.tokens
      await update($, cache, c => (c ? { ...c, tokens, window: e.context.window || c.window } : c))
    }
    return next(e)
  })

  // Une session reprise sait depuis combien de temps elle dort et sa taille.
  on('classic.SessionStart', async ($, e, next) => {
    const r = await next(e)
    if (e.source === 'clear' || e.source === 'compact') {
      await update($, cache, () => null)
      await update($, fold, () => null)
      if (e.source === 'clear') await update($, compaction, () => null)
    } else if ((e.source === 'resume' || e.source === 'fork') && typeof e.seconds_since_last_response === 'number') {
      const now = await $.clock.now()
      const lastAt = now - e.seconds_since_last_response * 1000
      const window = (await $.session.usage()).context.window
      const model = typeof e.model === 'string' ? e.model : await $.session.model()
      const tokens = typeof e.context_tokens === 'number' ? e.context_tokens : 0
      await update($, cache, () => ({ lastAt, tokens, window, model }))
    }
    return r
  }).catch(($, e, next) => next(e)) // une bande qui ne se remplit pas ne retient jamais la session

  // Chaque requête de la conversation lit ou écrit le cache : l'heure repart de là.
  on('turn.step', async function* ($, e, next) {
    if (!e.agentId) {
      const now = await $.clock.now()
      await update($, cache, c => ({ lastAt: now, tokens: c?.tokens ?? 0, window: c?.window ?? 0, model: c?.model ?? null }))
    }
    yield* next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId) return r
    const now = await $.clock.now()
    const c = await read($, cache)
    const lastAt = !c || now - c.lastAt > e.durationMs ? now : c.lastAt
    await measure($, lastAt, e.usage?.model ?? null)
    await update($, compaction, x => (x?.etat === 'cours' ? x : null))
    return r
  })

  on('prompt.change', async ($, e, next) => {
    const r = await next(e)
    if (norm(e.text).trim() !== norm(await read($, draft)).trim()) await update($, draft, () => e.text)
    const pour = e.text.trim()
    const vu = await read($, reco)
    if (pour === ecrit || (vu && vu.pour === pour)) return r
    arreter()
    // Le message a été envoyé, effacé ou refait : le conseil ne parle plus de lui.
    if (vu && (vu.etat === 'cours' || !pour.includes(vu.pour))) await update($, reco, () => null)
    if (conseille && pour.length >= MIN_LETTRES && !pour.startsWith('/') && !(await read($, isHidden))) {
      minuterie = $.clock.after(PAUSE_MS, () => void conseiller($, reglages, pour))
    }
    return r
  })

  // Garde-fou : un message tapé par la personne qui relirait 100 000 tokens ou plus sur un cache froid.
  on('prompt.submit', async ($, e, next) => {
    const tape = e.origin.kind === 'composer' || e.origin.kind === 'bridge' || e.origin.kind === 'sdk'
    if (!tape || e.turnId || e.isMeta || (e.command && SANS_GARDE.has(e.command.name))) return next(e)
    const vue = viewOf(await read($, cache), await $.clock.now())
    if (!vue || vue.mode !== 'cold' || vue.tokens < GARDE_TOKENS) return next(e)
    if ((await $.session.surfaces()).length === 0) return next(e) // sans écran, personne à qui demander
    if ((await $.session.usage()).promptCache?.isWarm) return next(e)
    if (laisserPasser === e.text) {
      laisserPasser = null
      return next(e)
    }

    const mien = mineModel(vue)
    const prix = mien ? ` (environ ${usd(costOf(mien, 'cold', vue.tokens))} au tarif de l'API)` : ''
    let choix = ''
    try {
      choix = await $.ui.ask(
        `Le cache est froid depuis ${vue.idle} : ce message va relire ${milliers(vue.tokens)} tokens sans cache${prix}. On fait quoi ?`,
        { header: 'Cache froid', options: [ENVOYER, COMPACTER, ANNULER] },
      )
    } catch {
      laisserPasser = e.text
    }
    if (choix === ENVOYER) return next(e)

    // Pas envoyé : le message retourne dans la saisie, ou à défaut dans la raison affichée.
    const remis = await $.prompt.fill({ text: e.text, mode: 'replace' }).then(r => r.isFilled, () => false)
    if (choix === COMPACTER) $.clock.after(300, () => void compacter($, e.text))
    const suite =
      choix === COMPACTER ? 'Compaction en cours, envoie ton message quand elle est finie.'
      : choix ? 'Message pas envoyé.'
      : 'Message pas envoyé. Renvoie-le pour passer sans la question.'
    const images = e.attachments?.length ? ' Les pièces jointes sont à remettre.' : ''
    return { drop: `${suite}${images}${remis ? '' : `\nTon message :\n${e.text}`}` }
  }).catch(($, e, next) => next(e)) // un garde-fou en panne n'avale jamais un message

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const ui = $.ui.resolve(e)
    const { Box, Button, Input, Text } = ui
    // Svg se dessine dans l'app et VS Code ; le terminal a la version texte.
    const Svg = e.surface !== 'terminal' && 'Svg' in ui ? ui.Svg : null
    const list = await read($, windows)
    const now = await $.clock.now()
    const faits = await read($, cache)
    const view = viewOf(faits, now)
    const cachee = await read($, isHidden)
    const etat = await read($, compaction)

    const columns = e.props.bodyColumns ?? e.viewport?.columns ?? 100
    const kind = kindOf(columns)
    const isWide = kind === 'wide'

    const mode = view?.mode ?? 'warm'
    const cold = mode === 'cold'
    const stored = await read($, fold)
    // La carte du cache est un dessin : pas de carte dans le terminal.
    const carteOuverte = Svg !== null && view !== null && (stored && stored.mode === mode ? stored.open : cold)
    // Un seul bouton : Hide replie tout sur les jauges, Show rouvre tout (recherche et carte).
    const ouvert = !cachee || carteOuverte
    const basculer = async () => {
      await update($, isHidden, () => ouvert)
      await update($, fold, () => ({ mode, open: !ouvert }))
    }
    const bouton = (
      <Box key="replier" flexShrink={0} alignItems="flex-start">
        <Button key="bascule" label={ouvert ? 'Hide' : 'Show'} onPress={basculer} />
      </Box>
    )
    const grow = <Box key="grow" flexGrow={1} />

    // ---------- Jauges : 7D, 5H, contexte ----------
    const jauge5h = list.find(w => w.kind === 'five_hour')
    const avantBlocage = jauge5h ? projection(jauge5h.percentUsed, jauge5h.resetsAt, now) : null
    // Repliée, la bande met le contexte sur la ligne des limites : les barres raccourcissent.
    const cells = kind === 'tight' || (isWide && (cachee || avantBlocage !== null)) ? TIGHT_CELLS : CELLS

    const jauge = (w: Window, i: number) => {
      const left = Math.max(0, Math.round((100 - w.percentUsed) * 10) / 10)
      const col = COLORS[w.kind] ?? TEXT
      const name = NAMES[w.kind] ?? w.kind.toUpperCase()
      const d = dots(left, cells)
      const reset = fmtReset(w.resetsAt, now)
      const low = left < LOW_AT ? <Text color={TEXT} bold> LOW</Text> : null
      const bloque = w.kind === 'five_hour' && avantBlocage !== null ? `bloqué dans ~${duree(avantBlocage)}` : null
      if (isWide) {
        return (
          <Box key={`w-${i}`} flexDirection="row" flexShrink={0} marginRight={3}>
            <Text color={MUTED} bold>{name} </Text>
            <Text color={col}>{d.on}</Text>
            <Text color={EMPTY}>{d.off}</Text>
            <Text color={col} bold> {left}% left</Text>
            {low}
            {reset ? <Text color={MUTED}> · {reset}</Text> : null}
            {bloque ? <Text color={ROUGE} bold> · {bloque}</Text> : null}
          </Box>
        )
      }
      return (
        <Box key={`w-${i}`} flexDirection="column" flexShrink={0} marginRight={3}>
          <Box flexDirection="row">
            <Text color={MUTED} bold>{name} </Text>
            <Text color={col}>{d.on}</Text>
            <Text color={EMPTY}>{d.off}</Text>
          </Box>
          <Box flexDirection="row">
            <Text color={col} bold>{left}% left</Text>
            {low}
          </Box>
          {reset ? <Text color={MUTED}>resets {reset}</Text> : null}
          {bloque ? <Text color={ROUGE} bold>{bloque}</Text> : null}
        </Box>
      )
    }

    const pct = faits && faits.window > 0 && faits.tokens > 0 ? Math.min(100, Math.round((faits.tokens / faits.window) * 100)) : null
    const contexte = pct === null || !faits ? null : (() => {
      const col = couleurContexte(pct)
      const d = dots(pct, cells)
      const barre = [
        <Text key="nom" color={MUTED} bold>CTX </Text>,
        <Text key="on" color={col}>{d.on}</Text>,
        <Text key="off" color={EMPTY}>{d.off}</Text>,
      ]
      return isWide ? (
        <Box key="ctx" flexDirection="row" flexShrink={0} marginRight={3}>
          {barre}
          <Text color={col} bold> {pct}% plein</Text>
        </Box>
      ) : (
        <Box key="ctx" flexDirection="column" flexShrink={0} marginRight={3}>
          <Box flexDirection="row">{barre}</Box>
          <Text color={col} bold>{pct}% plein</Text>
          <Text color={MUTED}>{milliers(faits.tokens)} / {milliers(faits.window)}</Text>
        </Box>
      )
    })()

    const boutonCompacter = pct !== null && pct >= COMPACTER_DES && !e.props.isWorking && etat?.etat !== 'cours' ? (
      <Box key="boite-compacter" flexShrink={0} alignItems="flex-start" marginLeft={kind === 'tight' ? 2 : 0} marginRight={2}>
        <Button key="compacter" label="Compacter" onPress={async () => {
          const brouillon = await $.prompt.read().then(b => b.text, () => '')
          await compacter($, brouillon)
        }} />
      </Box>
    ) : null
    const phrase = etat ? (
      <Box key="compaction" flexShrink={1} marginRight={2}>
        <Text color={etat.etat === 'fait' ? VERT : etat.etat === 'echec' ? ROUGE : AMBRE} bold>{etat.texte}</Text>
      </Box>
    ) : null

    const label = (
      <Box key="label" flexShrink={0} marginRight={isWide ? 2 : 3}>
        <Text color={TEXT} bold>USAGE</Text>
      </Box>
    )
    const usage = list.length > 0
      ? list.map(jauge)
      : [<Box key="wait" flexShrink={0} marginRight={3}><Text color={MUTED}>waiting for the first reply</Text></Box>]

    // ---------- Cache ----------
    const hue = HUE[mode]
    const mine = view ? mineModel(view) : undefined
    const restant = view ? Math.max(0, TTL_MIN - view.idleMin) : 0
    const badge = !view ? null : Svg
      ? [
          <Svg key="robo" source={roboSvg(mode)} alt={cold ? 'Robo, frozen' : 'Robo, bobbing'} width={ROBO_SIZE} height={ROBO_SIZE} isInteractive />,
          <Text key="gap"> </Text>,
          (() => {
            const c = chipSvg(mode)
            return <Svg key="chip" source={c.source} alt={WORD[mode]} width={c.w} height={c.h} />
          })(),
        ]
      : [<Text key="chip" backgroundColor={hue} color={INK} bold>{` ${WORD[mode]} `}</Text>]

    const summary = !view ? null : cold
      ? [
          <Text key="idle" color={hue} bold>{` ${view.idle}`}</Text>,
          mine ? <Text key="dot" color={MUTED}> · </Text> : null,
          mine ? <Text key="cost" color={TEXT} bold>{usd(costOf(mine, mode, view.tokens))}</Text> : null,
        ]
      : [<Text key="left" color={hue} bold>{` ${restant}m left`}</Text>]

    let rows
    if (kind === 'wide') {
      rows = (
        <Box key="row" flexDirection="row" flexWrap="wrap" paddingX={1} alignItems="center">
          {label}
          {usage}
          {cachee ? contexte : null}
          {view && !carteOuverte ? (
            <Box key="inline" flexDirection="row" flexShrink={0} marginRight={2} alignItems="center">
              {badge}
              {summary}
            </Box>
          ) : null}
          {cachee ? boutonCompacter : null}
          {cachee ? phrase : null}
          {grow}
          {bouton}
        </Box>
      )
    } else if (kind === 'stacked') {
      rows = (
        <Box key="row" flexDirection="row" flexWrap="wrap" paddingX={1}>
          {label}
          {usage}
          {contexte}
          {view && !carteOuverte ? (
            <Box key="block" flexDirection="column" flexShrink={0} marginRight={2}>
              <Box flexDirection="row" alignItems="center">{badge}</Box>
              <Text color={hue} bold>{cold ? `${view.idle} idle` : `${restant}m left`}</Text>
              {mine ? (
                <Box flexDirection="row">
                  <Text color={TEXT} bold>{usd(costOf(mine, mode, view.tokens))}</Text>
                  <Text color={MUTED}> next</Text>
                </Box>
              ) : null}
            </Box>
          ) : null}
          {boutonCompacter}
          {phrase}
          {grow}
          {bouton}
        </Box>
      )
    } else {
      rows = [
        <Box key="row" flexDirection="row" flexWrap="wrap" paddingX={1}>
          {label}
          {usage}
          {contexte}
        </Box>,
        <Box key="cache" flexDirection="row" flexWrap="wrap" paddingX={1} alignItems="center">
          {badge}
          {summary}
          {boutonCompacter}
          {phrase}
          {grow}
          {bouton}
        </Box>,
      ]
    }

    let card = null
    if (carteOuverte && Svg && view) {
      const c = cardSvg(view, kind, bandPx(columns))
      card = (
        <Box key="card" flexDirection="row">
          <Svg source={c.source} alt={c.alt} width={c.w} height={c.h} isInteractive={kind !== 'tight'} />
        </Box>
      )
    }

    // ---------- Recherche de skills et d'agents ----------
    let recherche = null
    if (!cachee) {
      const liste = await obtenir($, reglages).catch(() => []) // sans liste, les jauges restent
      const q = await read($, query)
      const enCherche = q.trim().length > 0
      const avis = enCherche ? null : await read($, reco)
      // Le conseil du modèle, sinon (en attente ou en panne) les mots du brouillon.
      const conseils = avis?.etat === 'fait'
        ? avis.choix.flatMap(c => {
            const e = liste.find(x => x.nom === c.nom && x.type === c.type)
            return e ? [{ ...e, pourquoi: c.pourquoi }] : []
          })
        : null
      const resultats: (Entree & { pourquoi?: string })[] =
        conseils ?? (enCherche ? chercher(liste, q, 6) : chercher(liste, await read($, draft), 3))
      const n = await read($, vidages)
      const largeur = Math.max(30, columns - 8)
      const titre = (r: Entree) => (r.type === 'agent' ? `agent ${r.nom}` : r.commande ? `/${r.nom}` : r.nom)
      // Une commande ne marche qu'en tête du message : le nom passe devant ce qui est déjà écrit.
      const ecrire = async (r: Entree) => {
        const nom = r.type === 'agent' ? `utilise l'agent ${r.nom}` : r.commande ? `/${r.nom}` : `utilise le skill ${r.nom}`
        const dedans = (await $.prompt.read()).text.trim()
        if (dedans === nom || dedans.startsWith(`${nom} `)) return
        // Déjà une commande en tête : une deuxième devant elle la casserait.
        if (dedans.startsWith('/')) return void (await $.prompt.fill({ text: `${dedans} ${nom} `, mode: 'replace' }))
        ecrit = `${nom} ${dedans}`.trim()
        await $.prompt.fill({ text: `${nom} ${dedans}`, mode: 'replace' })
      }
      // Champ non contrôlé : on ne lui renvoie jamais `value`, sinon un redessin en retard
      // remettrait des lettres déjà effacées. « Effacer » le recrée vide sous une autre clé.
      const vider = async () => { await update($, query, () => ''); await update($, vidages, x => x + 1) }
      recherche = (
        <Box key="recherche" flexDirection="column" paddingX={1}>
          <Box flexDirection="row" flexWrap="wrap" alignItems="center">
            {isWide ? contexte : null}
            {isWide ? boutonCompacter : null}
            {isWide ? phrase : null}
            <Box key="titre" flexShrink={0} marginRight={1}><Text color={TEXT} bold>SKILLS</Text></Box>
            <Box key="champ" width={isWide ? '50%' : '70%'} marginRight={1}>
              <Input key={n ? `q${n}` : 'q'} placeholder="un mot : RGPD, logo, bug, slides, partiel…" submitLabel="⌕"
                onInput={v => { void update($, query, () => v) }}
                onSubmit={v => { void update($, query, () => v) }} />
            </Box>
            {enCherche ? <Button key="vider" label="Effacer" onPress={vider} /> : null}
          </Box>
          {conseils ? <Text color={conseils.length ? TEXT : MUTED} bold={conseils.length > 0}>{conseils.length ? 'RECOMMANDÉ pour ton message' : 'Aucun skill ni agent utile pour ce message.'}</Text> : null}
          {avis?.etat === 'cours' ? <Text color={MUTED}>Je lis ton message et la conversation…</Text> : null}
          {!enCherche && !conseils && resultats.length ? <Text color={MUTED}>D'après ce que tu écris :</Text> : null}
          {enCherche && !resultats.length ? <Text color={YELLOW}>Rien pour « {q.trim()} » · essaie : relire, jeu, cours, site…</Text> : null}
          {resultats.map(r => (
            <Box key={`${r.type}-${r.nom}`} flexDirection="row" gap={1} alignItems="flex-start" marginTop={1}>
              <Box minWidth={24} flexShrink={0}>
                <Button key={`r-${r.type}-${norm(r.nom)}`} label={titre(r)} onPress={() => ecrire(r)} />
              </Box>
              <Box flexDirection="column" flexShrink={1}>
                <Text color={TEXT} wrap="wrap">
                  <Text color={r.type === 'agent' ? YELLOW : ORANGE} bold>{r.type === 'agent' ? 'AGENT ' : 'SKILL '}</Text>
                  {r.usage.slice(0, largeur * 2)}
                </Text>
                {r.pourquoi ? <Text color={VERT} wrap="wrap">{`pourquoi · ${r.pourquoi}`}</Text>
                  : r.quand ? <Text color={MUTED} wrap="truncate-end">{`quand · ${r.quand}`.slice(0, largeur)}</Text> : null}
              </Box>
            </Box>
          ))}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" backgroundColor={BG}>
        {rows}
        {card}
        {recherche}
      </Box>
    )
  })
}
