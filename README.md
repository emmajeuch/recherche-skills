# recherche-skills

A Claude Code mod that adds a search band above the prompt. Type a word or a theme ("pdf", "logo", "my code crashes") and it lists the skills and agents that match; click one to insert it in the prompt (`/name` for a skill that is a command, `utilise l'agent name` for an agent). While you type in the prompt itself, it also suggests the three closest skills.

The interface is in French. It reads files only, never writes them, and sends nothing online.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install recherche-skills --marketplace emmajeuch/recherche-skills
```

From a shell:

```
claude plugin install recherche-skills --marketplace emmajeuch/recherche-skills
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `emmajeuch/recherche-skills`, then Add plugin.

Answer `y` to add the marketplace, then pick a scope (user is the usual one).

## What it searches

- **Without settings:** the `description` of each `SKILL.md` in `~/.claude/skills`, the agents in `~/.claude/agents`, and the agents in the open project's `.claude/agents`.
- **With a catalogue (optional):** two settings, `skills_catalogue` and `agents_catalogue`, each an absolute path to a Markdown file with tables like this one. When a skills catalogue is set, it replaces the `SKILL.md` descriptions, so you can write them in your own words and language.

```
| Skill | What it does | When to use it | Where it works |
|---|---|---|---|
| pdf-tools | Merge and split PDF files | "merge these PDFs" | Everywhere |
```

Set them in `/config` or in `settings.json` under `pluginConfigs["recherche-skills@recherche-skills"].options`.

Search ignores accents and case, matches whole words from their start, and knows a few French synonyms (for example "plante" also finds debugging skills).

## Use

- **Hide** folds the band to one line; **Show** brings it back. `/recherche-skills` does the same.
- **Effacer** clears the search.
- The small ⌕ button beside the field is drawn by the desktop app for every mod input; it runs the search.

## Limits

- Interface in French only.
- Made for Claude Code 2.1.32x (mods are an early-access feature and may change).
- The desktop app always draws a submit button next to a mod's text field.

## Development

```
claude plugin validate .
claude plugin test .
```

## Licence

MIT, see `LICENSE`.

---

## En bref (français)

Un mod pour Claude Code : une bande au-dessus de la saisie pour chercher un skill ou un agent par un mot ou un thème, et l'écrire dans la saisie d'un clic. Il ne fait que lire des fichiers et n'envoie rien en ligne. Installation : `/plugin install recherche-skills --marketplace emmajeuch/recherche-skills`. Deux réglages facultatifs donnent des catalogues Markdown en français à la place des descriptions des `SKILL.md`.
