export type Requete = string

declare module 'claude-code' {
  interface PluginState {
    'recherche-skills': { query: string; draft: string; isHidden: boolean; vidages: number }
  }
}
