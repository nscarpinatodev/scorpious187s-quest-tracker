import { MODULE_ID } from './constants.js';
import { ThemeManager as LibThemeManager } from './lib.js';

/**
 * Thin delegate to the shared library's ThemeManager (scorpious187s-lib).
 *
 * The full theming engine — the canonical --s187-* variables, the mirrored
 * --sqt-* prefix this module's stylesheet reads, window-chrome styling, and
 * the [data-sqt-theme] re-stamping — lives in the library. This class keeps
 * the static call signatures the rest of the module (and older sibling
 * modules via mod.api.ThemeManager) was written against.
 *
 * The theming registration itself (prefix, window class, inline targets,
 * font overrides) happens in main.js at init.
 */

export class ThemeManager {

  /** Apply the family theme (or an explicit id) globally. */
  static apply(themeId) {
    return LibThemeManager.apply(themeId);
  }

  /** The theme on this user's screen: the family theme, or their HUD's while they match it. */
  static current() {
    return LibThemeManager.getActiveTheme();
  }

  /** Apply the theme to a single application element. */
  static applyToElement(el, themeId) {
    LibThemeManager.applyToElement(el, MODULE_ID, themeId);
  }

  /** Show a set of canonical --s187-* values without saving them. */
  static previewVars(vars) {
    LibThemeManager.previewVars(vars);
  }

  /** The family-wide active theme id (lib is the authority). */
  static activeThemeId() {
    return LibThemeManager.activeThemeId();
  }
}
