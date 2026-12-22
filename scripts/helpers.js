import { MODULE_ID } from './constants.js';
import { SqtConfirmDialog } from './apps/confirm-dialog.js';
import { registerHelpers, preloadTemplates as preloadModuleTemplates } from './lib.js';

/** Register Handlebars helpers used by SQT templates. */
export function registerHandlebarsHelpers() {
  // Comparison/JSON helpers (sqt-eq, sqt-ne, sqt-or, sqt-and, sqt-not,
  // sqt-gt, sqt-gte, sqt-json, concat, ...) come from the shared library.
  registerHelpers('sqt');

  Handlebars.registerHelper('sqt-img-or', (img, fallback) =>
    (img && img !== 'icons/svg/book.svg') ? img : fallback);

  Handlebars.registerHelper('sqt-currency-label', (key, currencyDef) => {
    const entry = (currencyDef ?? []).find(c => c.key === key);
    return entry?.label ?? key.toUpperCase();
  });

  Handlebars.registerHelper('sqt-localize-status', (status) =>
    game.i18n.localize(`QUESTTRACKER.Status.${status}`));
}

/** Pre-load all SQT Handlebars templates. */
export async function preloadTemplates() {
  return preloadModuleTemplates(MODULE_ID, [
    'quest-tracker.hbs',
    'quest-sheet.hbs',
    'quest-note.hbs',
    'system-config.hbs',
    'reward-dialog.hbs',
    'confirm-dialog.hbs',
  ]);
}

/** Resolve a UUID to its document (async). Returns null if not found. */
export async function resolveUuid(uuid) {
  if (!uuid) return null;
  try {
    return await fromUuid(uuid);
  } catch {
    return null;
  }
}

/** Get all player-controlled characters. */
export function getPartyActors() {
  return game.actors.filter(a =>
    a.hasPlayerOwner && a.type === 'character' && !a.isToken
  );
}

/** Format a number as a currency string. */
export function formatCurrency(amount, label) {
  if (!amount) return null;
  return `${amount} ${label}`;
}

/**
 * Show a confirmation dialog.
 * @param {string} title
 * @param {string} content
 * @returns {Promise<boolean>}
 */
export function confirmDialog(title, content) {
  return SqtConfirmDialog.confirm(title, content);
}

/**
 * Enrich a quest's short description for reading: links and inline rolls work,
 * and line breaks typed into the plain-text field are kept.
 */
export async function enrichDescription(text) {
  if (!text) return '';
  const html = /<[a-z][^>]*>/i.test(text) ? text : text.replace(/\r?\n/g, '<br>');
  return foundry.applications.ux.TextEditor.implementation.enrichHTML(html);
}

/** Truncate a string to maxLen characters. */
export function truncate(str, maxLen = 80) {
  if (!str) return '';
  return str.length > maxLen ? str.slice(0, maxLen - 1) + '…' : str;
}

/** Strip HTML tags from a string. */
export function stripHtml(html) {
  const tmp = document.createElement('div');
  tmp.innerHTML = html ?? '';
  return tmp.textContent || '';
}
