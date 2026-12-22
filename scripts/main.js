/**
 * Scorpious Quest Tracker — main entry point
 * Foundry VTT v13/v14
 */

import { MODULE_ID, LIB_ID, SOCKET_TYPES, SETTINGS } from './constants.js';
import { registerSettings, setSystemConfigApp } from './settings.js';
import { registerHandlebarsHelpers, preloadTemplates } from './helpers.js';
import { QuestStore } from './data/quest-store.js';
import { ThemeManager } from './theme-manager.js';
import { QuestTrackerApp } from './apps/quest-tracker.js';
import { QuestNoteApp } from './apps/quest-note.js';
import { SystemConfigApp } from './apps/system-config.js';
import { canDropOnQuests, linkToQuest } from './data/quest-links.js';
import { registerTheming, isPrimaryGM } from './lib.js';

// ── Theming registration (shared library) ─────────────────────────────────

// Elements Foundry's stylesheet overrides with high-specificity rules; the
// library punches through with inline !important var() references.
const INLINE_BG_TARGETS = [
  // The quest note draws its own frame, so its window stays see-through.
  ['.sqt-window:not(.sqt-note)', 'var(--sqt-bg-primary)', 'var(--sqt-text-primary)'],
  ['.sqt-tabbar',         'var(--sqt-bg-header)',    null],
  ['.sqt-sheet-header',   'var(--sqt-bg-header)',    null],
  ['.sqt-section',        'var(--sqt-bg-secondary)', null],
  ['.sqt-config-section', 'var(--sqt-bg-secondary)', null],
  ['.sqt-sheet-footer',   'var(--sqt-bg-secondary)', null],
  ['.sqt-tab-content',    'var(--sqt-bg-primary)',   null],
  ['.sqt-panels',         'var(--sqt-bg-primary)',   null],
  ['.sqt-quest-item',     'var(--sqt-bg-item)',      null],
  ['.sqt-actor-row',      'var(--sqt-bg-item)',      null],
  ['.sqt-rewards-header', 'var(--sqt-bg-header)',    null],
  ['.sqt-sheet-form',     'transparent',             null],
  ['.sqt-sheet-body',     'transparent',             null],
  ['.sqt-config-body',    'transparent',             null],
];

/** GM-configured font overrides, expressed as canonical --s187-* vars. */
function fontOverrides() {
  try {
    const cfg = game.settings.get(MODULE_ID, SETTINGS.SYSTEM_CONFIG);
    const overrides = {};
    if (cfg?.fontHeading) overrides['--s187-font-heading'] = cfg.fontHeading;
    if (cfg?.fontBody)    overrides['--s187-font-body']    = cfg.fontBody;
    return overrides;
  } catch { return {}; }
}

function registerLibTheming() {
  registerTheming({
    moduleId: MODULE_ID,
    prefix: '--sqt-',
    windowClass: 'sqt-window',
    datasetKey: 'sqtTheme',
    inlineTargets: INLINE_BG_TARGETS,
    extraVars: fontOverrides(),
  });
}

// ── Init ──────────────────────────────────────────────────────────────────

// The library's code is imported directly, but it also has to be ACTIVE: its
// own init registers the family theme setting and stylesheet this module
// relies on. Foundry refuses to activate the module without its required lib,
// but guard against odd states (lib installed but disabled) anyway.
let _libMissing = false;

Hooks.once('init', () => {
  if (!game.modules.get(LIB_ID)?.active) {
    _libMissing = true;
    Hooks.once('ready', () => ui.notifications.error(
      `${MODULE_ID} requires the "Scorpious187's Module Library" (${LIB_ID}) module. ` +
      'Please install and enable it.'));
    return;
  }

  // Wire up the circular dependency in settings.js
  setSystemConfigApp(SystemConfigApp);

  registerSettings();
  registerHandlebarsHelpers();
  registerLibTheming();

  // Fonts live in the system config; refresh the registration when it changes.
  Hooks.on('sqt.systemConfigChanged', () => {
    registerLibTheming();
    ThemeManager.apply();
  });

  console.log(`${MODULE_ID} | Initialized`);
});

// ── Ready ─────────────────────────────────────────────────────────────────

// Local snapshots — used by players to detect transitions and show notifications.
let _questStatusCache    = {};
let _objectiveStateCache = {}; // key: "questId::objectiveId", value: completed boolean

Hooks.once('ready', async () => {
  if (_libMissing) return;
  await preloadTemplates();
  if (isPrimaryGM()) await QuestStore.migrate();
  ThemeManager.apply();

  // Re-apply theme on all clients whenever the (legacy) world setting changes.
  Hooks.on('sqt.themeChanged', (id) => ThemeManager.apply(id));

  // The library's family theme is the authority. Mirror it into this module's
  // legacy theme setting so older sibling releases (which read it directly)
  // stay in sync. World write — primary GM only.
  Hooks.on('s187lib.themeChanged', (id) => {
    if (!isPrimaryGM()) return;
    if (game.settings.get(MODULE_ID, SETTINGS.THEME) !== id) {
      game.settings.set(MODULE_ID, SETTINGS.THEME, id);
    }
  });

  // Seed caches so the first questDataRefresh doesn't false-positive.
  _questStatusCache    = _buildStatusSnapshot();
  _objectiveStateCache = _buildObjectiveSnapshot();

  // Socket listener — all clients receive quest-related socket messages
  game.socket.on(`module.${MODULE_ID}`, async (data) => {
    switch (data.type) {
      case SOCKET_TYPES.QUEST_NOTE:
        // Manual "Send to Players" from the tracker — show on non-GM clients.
        if (!game.user.isGM) {
          QuestNoteApp.show(data.questId, data.noteOptions ?? {});
        }
        break;

      case SOCKET_TYPES.REFRESH:
        QuestTrackerApp.instance?.render();
        break;

      // Player-initiated writes — only the primary active GM executes them, after
      // checking the sender's role. Each says what to change, never the new data,
      // so a player's out-of-date copy cannot overwrite the GM's.
      case SOCKET_TYPES.PLAYER_TOGGLE: {
        if (!isPrimaryGM() || !QuestStore.get(data.questId)) break;
        const sender = game.users.get(data.userId);
        const sysConfig = game.settings.get(MODULE_ID, SETTINGS.SYSTEM_CONFIG);
        if (!sender || sender.role < (sysConfig.minObjectiveRole ?? 1)) break;
        await QuestStore.update(data.questId, quest => ({
          objectives: (quest.objectives ?? []).map(o =>
            o.id === data.objectiveId && !o.hidden ? { ...o, completed: !!data.completed } : o),
        }));
        break;
      }

      case SOCKET_TYPES.PLAYER_DROP:
        if (!isPrimaryGM() || !QuestStore.get(data.questId)) break;
        if (!canDropOnQuests(game.users.get(data.userId))) break;
        await linkToQuest(data.questId, data.dropType, data.uuid);
        break;
    }
  });

  // On player clients: when quest data arrives (via settings onChange), compare
  // cached snapshots to detect status transitions and objective completions, then
  // fire the appropriate notification popup.
  Hooks.on('sqt.questDataRefresh', () => {
    if (game.user.isGM) return;

    // Swap the caches first, whatever is shown below: a player who mutes the
    // popups and turns them back on should not get everything they missed.
    const prevStatuses      = _questStatusCache;
    const prevObjectives    = _objectiveStateCache;
    const currentStatuses   = _buildStatusSnapshot();
    const currentObjectives = _buildObjectiveSnapshot();
    _questStatusCache    = currentStatuses;
    _objectiveStateCache = currentObjectives;

    const becameActive = Object.entries(currentStatuses)
      .some(([id, status]) => status === 'active' && prevStatuses[id] !== 'active');
    if (becameActive && game.settings.get(MODULE_ID, SETTINGS.SYSTEM_CONFIG).autoShowTracker) {
      QuestTrackerApp.open();
    }

    if (!game.settings.get(MODULE_ID, SETTINGS.NOTIFICATIONS).questNoteEnabled) return;

    // ── Quest status notifications ──
    for (const [id, newStatus] of Object.entries(currentStatuses)) {
      const prevStatus = prevStatuses[id];
      // A quest seen for the first time is only news if it can be taken up.
      const news = prevStatus === undefined
        ? ['available', 'active']
        : ['available', 'active', 'completed', 'failed'];
      if (prevStatus !== newStatus && news.includes(newStatus)) {
        QuestNoteApp.show(id, { type: 'quest', status: newStatus });
      }
    }

    // ── Objective notifications ──
    // Only fire for quests that are active or available (not completed/failed).
    // Three cases: new objective added, hidden objective revealed, objective completed.
    for (const [key, curr] of Object.entries(currentObjectives)) {
      const prev = prevObjectives[key];
      const [questId, objectiveId] = key.split('::');
      if (prevStatuses[questId] === undefined) continue; // new quest: its own note lists these
      const quest     = QuestStore.get(questId);
      const objective = quest?.objectives?.find(o => o.id === objectiveId);
      if (!objective || curr.hidden) continue;
      if (!(quest.status === 'available' || quest.status === 'active')) continue;

      if (prev === undefined) {
        // Newly added objective (not previously in cache at all)
        QuestNoteApp.show(questId, { type: 'objectiveNew', objectiveText: objective.text });
      } else if (prev.hidden === true && curr.hidden === false) {
        // Hidden objective revealed to players
        QuestNoteApp.show(questId, { type: 'objectiveNew', objectiveText: objective.text });
      } else if (prev.completed === false && curr.completed === true) {
        // Objective marked complete
        QuestNoteApp.show(questId, { type: 'objective', objectiveText: objective.text });
      }
    }
  });

  // On GM clients: keep caches in sync (guards against role changes mid-session).
  Hooks.on('sqt.questUpdated', () => {
    if (game.user.isGM) {
      _questStatusCache    = _buildStatusSnapshot();
      _objectiveStateCache = _buildObjectiveSnapshot();
    }
    // Broadcast a refresh to other clients (multi-tab / multi-GM support).
    game.socket.emit(`module.${MODULE_ID}`, { type: SOCKET_TYPES.REFRESH });
  });

  // Inject journal button now that the full UI is rendered
  _injectJournalButton();

  console.log(`${MODULE_ID} | Ready`);
});

// ── Helpers ───────────────────────────────────────────────────────────────

/** Returns a { [questId]: status } map of all current quests. */
function _buildStatusSnapshot() {
  const all = QuestStore.getAll();
  return Object.fromEntries(Object.entries(all).map(([id, q]) => [id, q.status]));
}

/** Returns a { "questId::objectiveId": { completed, hidden } } map of all current objectives. */
function _buildObjectiveSnapshot() {
  const all = QuestStore.getAll();
  const snap = {};
  for (const [questId, quest] of Object.entries(all)) {
    for (const obj of (quest.objectives ?? [])) {
      snap[`${questId}::${obj.id}`] = { completed: !!obj.completed, hidden: !!obj.hidden };
    }
  }
  return snap;
}

// ── Journal sidebar button ────────────────────────────────────────────────

/**
 * Inject the Quest Tracker button into the Journal Notes sidebar header.
 * Called from both render hooks and once on ready.
 */
function _injectJournalButton() {
  const journalEl = document.querySelector('#journal');
  if (!journalEl) return;
  if (journalEl.querySelector('.sqt-open-tracker')) return;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'sqt-open-tracker';
  btn.title = game.i18n.localize('QUESTTRACKER.Open');
  btn.innerHTML = `<i class="fas fa-scroll"></i> ${game.i18n.localize('QUESTTRACKER.Title')}`;
  btn.addEventListener('click', () => QuestTrackerApp.open());

  // Find the existing action-buttons row, then insert our button AFTER it
  // as a sibling so it gets its own full-width row below Create Entry/Folder.
  const actionsRow = journalEl.querySelector('.header-actions')
    ?? journalEl.querySelector('.action-buttons');

  if (actionsRow) {
    actionsRow.insertAdjacentElement('afterend', btn);
  } else {
    // Fallback: append to the directory header
    const header = journalEl.querySelector('header.directory-header') ?? journalEl.querySelector('header');
    if (header) header.appendChild(btn);
  }
}

// Fire after the journal tab is (re-)rendered — covers both old Application
// and any renamed ApplicationV2 variant
Hooks.on('renderJournalDirectory', _injectJournalButton);

// Fallback: some v13 builds rename or restructure the sidebar tab class
Hooks.on('renderSidebarTab', (app) => {
  if (app.id === 'journal') _injectJournalButton();
});

// ── Export public API ──────────────────────────────────────────────────────

Hooks.once('ready', () => {
  game.modules.get(MODULE_ID).api = {
    QuestStore,
    QuestTrackerApp,
    QuestNoteApp,
    SystemConfigApp,
    ThemeManager,
    openTracker: () => QuestTrackerApp.open(),
    createQuest: (data) => QuestStore.create(data),
    getQuests:   () => QuestStore.list(),
    getQuest:    (id) => QuestStore.get(id),
  };
});
