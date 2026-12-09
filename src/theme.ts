/** Every theme, in the order the switcher cycles through them. */
export const THEMES = ['ghost', 'sticker', 'pager'] as const
export type Theme = (typeof THEMES)[number]

/** Where the chosen theme is saved. index.html's inline script uses the same key. */
export const STORAGE_KEY = 'glyphchat-theme'

/** Shown on the switcher. Record<Theme, …> makes the build fail if a new theme has no label. */
export const THEME_LABELS: Record<Theme, string> = {
  ghost: 'Ghost signal',
  sticker: 'Sticker sheet',
  pager: 'Pager',
}

/** Browser toolbar colour for each theme (the theme-color meta tag). */
export const THEME_COLORS: Record<Theme, string> = {
  ghost: '#07070c',
  sticker: '#fff4d6',
  pager: '#1c1d21',
}

/** Returns the theme if `value` is a known theme name, otherwise null. Saved data is untrusted. */
export function parseTheme(value: unknown): Theme | null {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value) ? (value as Theme) : null
}

/** The saved theme if there is a valid one; otherwise follow the system: dark → ghost, light → sticker. */
export function resolveTheme(saved: unknown, prefersDark: boolean): Theme {
  return parseTheme(saved) ?? (prefersDark ? 'ghost' : 'sticker')
}

/** The theme after `current`, wrapping round to the first. */
export function nextTheme(current: Theme): Theme {
  return THEMES[(THEMES.indexOf(current) + 1) % THEMES.length]
}