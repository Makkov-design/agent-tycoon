/**
 * The office themes by name: what the settings offer and the browser remembers. The
 * themes themselves (colours, light, the view outside) are in `themes.ts`, which the
 * interface does not load. A new theme goes at the end; a name is never reused.
 */
export const OFFICE_THEMES = ['classic', 'neon'] as const;
export type OfficeThemeId = (typeof OFFICE_THEMES)[number];

export function isOfficeTheme(value: unknown): value is OfficeThemeId {
  return (OFFICE_THEMES as readonly unknown[]).includes(value);
}
