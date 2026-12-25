# barre-emma

A Claude Code mod that puts one band above the prompt:

- **USAGE:** what is left of your 7-day and 5-hour limits, and when they reset. If your current pace would hit the 5-hour limit before it resets, the band says when.
- **CTX:** how full the conversation is, with a **Compacter** button from 70 %.
- **WARM / COLD:** the state of the prompt cache, the estimated price of the next message, and a small animated Claude that freezes when the cache does.
- **SKILLS:** type a word or a theme ("pdf", "logo", "my code crashes") to find a skill or an agent.
- **RECOMMANDÉ:** as you type, the band compares your message and the conversation with your skills and agents, and recommends up to three of your skills or agents, each with the words that led to it. No model call, no tokens.
- **Hide / Show:** fold everything into one line, with the search next to WARM / COLD; recommendations appear below it. `/barre-emma` does the same.

Click a skill or an agent, found or recommended, and it is written in the prompt box in front of your message (`/name` for a skill that is a command, `utilise l'agent name` for an agent). You still press Enter yourself.

The interface is mostly in French. This repository used to hold `recherche-skills`, the search alone; the band replaces it.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install barre-emma --marketplace emmajeuch/recherche-skills
```

From a shell:

```
claude plugin install barre-emma --marketplace emmajeuch/recherche-skills
```

In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `emmajeuch/recherche-skills`, then Add plugin.

If you had `recherche-skills`, uninstall it first: `claude plugin uninstall recherche-skills`.

## Recommendations: how they work

Everything is computed on your computer, so a recommendation costs no tokens. The mod looks at the words of your draft: the rarer a word is in your list of skills and agents, the more it counts. It knows word families and common synonyms, mostly in French ("diapo" leads to slides, "partiel" to revision). Your last five messages count less; they decide when the draft is a vague request such as "aide-moi à préparer demain".

It matches words, not meaning. When nothing clearly fits, the band stays empty. To teach it a word, add a line to `THEMES` in `hooks/recommandation.ts`. To turn recommendations off, set `recommandations` to `false`.

## Settings

In `/config`, or in `settings.json` under `pluginConfigs["barre-emma@recherche-skills"].options`:

| Setting | What it does |
|---|---|
| `recommandations` | `true` by default. `false`: only the search field. |
| `skills_catalogue` | Path to a Markdown file that describes your skills in your own words. Without it, the mod reads each `SKILL.md` in `~/.claude/skills`. |
| `agents_catalogue` | The same for agents. Those in `~/.claude/agents` and in the project's `.claude/agents` are always included. |

A catalogue is made of tables like this one:

```
| Skill | What it does | When to use it | Where it works |
|---|---|---|---|
| pdf-tools | Merge and split PDF files | "merge these PDFs" | Everywhere |
```

## Cold cache question

If the cache is cold and your message would reread 100,000 tokens or more, the mod asks first: send anyway, compact first, or cancel. A message you don't send goes back to the prompt box.

## Limits

- Mods are an early-access feature of Claude Code and may change.
- Without a catalogue, skills that come from plugins are not listed.
- Prices are estimates at API rates.

## Development

```
claude plugin validate .
claude plugin test .
```

## Credits and licence

MIT, see `LICENSE`. The gauges and the cache drawings come from [ribbon](https://github.com/robonuggets/ribbon) by Jay E (RoboNuggets). Outfit font, SIL Open Font License 1.1.

---

## En bref (français)

Une seule bande au-dessus de la saisie : tes limites 5 h et 7 jours, le contexte, l'état du cache avec le petit Claude, la recherche d'un skill ou d'un agent, et la recommandation. Pendant que tu écris, la bande compare ton message et la conversation à ta liste et te propose jusqu'à trois skills ou agents, avec les mots qui l'y ont menée. Le calcul se fait sur ton ordinateur, sans aucun token. Un clic écrit le nom devant ton message ; c'est toi qui envoies. Le réglage `recommandations` coupe les recommandations.

Installation : `/plugin install barre-emma --marketplace emmajeuch/recherche-skills`.
