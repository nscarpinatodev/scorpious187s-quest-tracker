import { MODULE_ID, QUEST_STATUS, SETTINGS, SOCKET_TYPES } from '../constants.js';
import { QuestStore } from '../data/quest-store.js';
import { ThemeManager } from '../theme-manager.js';
import { getSystemPreset } from '../data/system-presets.js';
import { canDropOnQuests, dropTypeFor, linkToQuest } from '../data/quest-links.js';
import { confirmDialog, enrichDescription } from '../helpers.js';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const { TextEditor, FormDataExtended } = foundry.applications.ux;
const { FilePicker, ImagePopout } = foundry.applications.apps;

export class QuestSheetApp extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: 'sqt-sheet',
    classes: ['sqt-window', 'sqt-sheet'],
    tag: 'div',
    window: {
      frame: true,
      positioned: true,
      title: 'QUESTTRACKER.Quest.Name',
      icon: 'fas fa-scroll',
      minimizable: true,
      resizable: true,
    },
    position: { width: 946, height: 1030 },
    actions: {
      saveQuest:        QuestSheetApp._onSave,
      cancel:           QuestSheetApp._onCancel,
      deleteQuest:      QuestSheetApp._onDeleteQuest,
      addObjective:          QuestSheetApp._onAddObjective,
      removeObjective:       QuestSheetApp._onRemoveObjective,
      toggleObjective:       QuestSheetApp._onToggleObjective,
      toggleObjectiveHidden: QuestSheetApp._onToggleObjectiveHidden,
      removeQuestgiver: QuestSheetApp._onRemoveQuestgiver,
      removeLocation:   QuestSheetApp._onRemoveLocation,
      removeJournal:    QuestSheetApp._onRemoveJournal,
      openJournal:      QuestSheetApp._onOpenJournal,
      removeRewardItem: QuestSheetApp._onRemoveRewardItem,
      pickImage:        QuestSheetApp._onPickImage,
      rollLootRoller:   QuestSheetApp._onRollLootRoller,
    },
  };

  static PARTS = {
    sheet: {
      template: `modules/${MODULE_ID}/templates/quest-sheet.hbs`,
      scrollable: ['.sqt-sheet-body'],
    },
  };

  /** @param {string} questId */
  constructor(questId, options = {}) {
    super({ ...options, id: `sqt-sheet-${questId}` });
    this.questId = questId;
  }

  /** True while the form holds edits that have not been saved yet. */
  _dirty = false;

  /** The quest's updatedAt as last shown or saved here. */
  _seenUpdatedAt = null;

  get quest() { return QuestStore.get(this.questId); }

  get title() {
    return this.quest?.name ?? game.i18n.localize('QUESTTRACKER.Quest.Name');
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    const quest = this.quest;
    if (!quest) return { ...ctx, missing: true, themeId: ThemeManager.activeThemeId() };
    this._seenUpdatedAt = quest.updatedAt;

    const sysConfig = game.settings.get(MODULE_ID, SETTINGS.SYSTEM_CONFIG);
    const preset    = getSystemPreset(sysConfig.preset);
    const currency  = sysConfig.currency?.length ? sysConfig.currency : (preset.currency ?? []);

    const minObjectiveRole = sysConfig.minObjectiveRole ?? 1;
    const canToggleObjective = game.user.isGM || game.user.role >= minObjectiveRole;

    // Resolve journal entries and enrich their text pages for inline display
    const journalContent = [];
    for (const entry of quest.journalEntries ?? []) {
      const doc = await fromUuid(entry.uuid).catch(() => null);
      if (!doc) continue;
      const pages = doc.pages?.contents ?? [];
      const enrichedPages = [];
      for (const page of pages) {
        if (page.type === 'text') {
          const raw  = page.text?.content ?? '';
          const html = await TextEditor.implementation.enrichHTML(raw);
          enrichedPages.push({
            uuid:       page.uuid,
            name:       page.name,
            content:    html,   // enriched — for player read-only view
            rawContent: raw,    // source HTML — seeded into the GM editor
          });
        }
      }
      if (enrichedPages.length) {
        journalContent.push({ uuid: entry.uuid, name: entry.name, pages: enrichedPages });
      }
    }

    const lootRollerActive = !!(game.modules.get('scorpious187s-loot-roller')?.active)
      && typeof window.LootRoller?.openQuestRewards === 'function';

    return {
      ...ctx,
      quest,
      isGM: game.user.isGM,
      lootRollerActive,
      themeId: ThemeManager.activeThemeId(),
      description: game.user.isGM ? '' : await enrichDescription(quest.description),
      statusOptions: Object.values(QUEST_STATUS).map(s => ({
        value: s,
        label: game.i18n.localize(`QUESTTRACKER.Status.${s}`),
        selected: quest.status === s,
      })),
      xpEnabled:          sysConfig.xpEnabled ?? preset.xpEnabled,
      currencyEnabled:    sysConfig.currencyEnabled ?? preset.currencyEnabled,
      currency,
      canToggleObjective,
      canDrop: canDropOnQuests(),
      journalContent,
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    ThemeManager.applyToElement(this.element, context.themeId);

    // Update window title bar to reflect the actual quest name (frame doesn't re-render on updates)
    const titleEl = this.element.querySelector('.window-title');
    if (titleEl) titleEl.textContent = this.title;

    // Spin up inline editors for linked journal pages (GM only)
    if (context.isGM) this._initJournalEditors().catch(console.error);

    // All listeners go on the persistent outer element — only register once.
    // Re-renders replace inner template content but this.element stays the same,
    // so these listeners survive re-renders without needing to be re-added.
    if (!this._hookId) {
      const el = this.element;

      el.addEventListener('dragover', this._onDragOver.bind(this));
      el.addEventListener('dragleave', this._onDragLeave.bind(this));
      el.addEventListener('drop',     this._onDrop.bind(this));
      el.addEventListener('dblclick', this._onDblClick.bind(this));
      // Enter in the only text field of a form submits it, which would reload the page.
      el.addEventListener('submit', (event) => event.preventDefault());

      const saveSoon   = foundry.utils.debounce(() => this._flush(), 600);
      const saveSooner = foundry.utils.debounce(() => this._flush(), 200);
      el.addEventListener('input',  () => { this._dirty = true; saveSoon(); });
      el.addEventListener('change', () => { this._dirty = true; saveSooner(); });

      // Fires on ALL clients (via settings onChange) whenever any quest is saved.
      this._hookId = Hooks.on('sqt.questDataRefresh', () => this._onQuestData());
    }
  }

  /** Re-render when this quest was changed elsewhere, keeping what is being typed. */
  async _onQuestData() {
    if (this._saving || this.quest?.updatedAt === this._seenUpdatedAt) return;
    await this._flush();
    if (this.rendered) this.render();
  }

  async _preClose(options) {
    await super._preClose(options);
    await this._flush(); // the last keystrokes may still be waiting to be saved
  }

  _onClose(options) {
    super._onClose(options);
    Hooks.off('sqt.questDataRefresh', this._hookId);
    this._hookId = null;
  }

  // ── Inline journal editors ───────────────────────────────────────────────

  /**
   * For each linked journal text page, replace the read-only placeholder with a
   * live ProseMirror editor. Changes are auto-saved back to the JournalEntryPage
   * document after a short debounce. Runs after every render; existing editors
   * are destroyed and recreated because HandlebarsApplicationMixin replaces the DOM.
   */
  async _initJournalEditors() {
    await customElements.whenDefined('prose-mirror');

    const saveToPage = foundry.utils.debounce(async (pageUuid, content) => {
      const page = await fromUuid(pageUuid).catch(() => null);
      if (page) await page.update({ 'text.content': content });
    }, 1200);

    for (const container of this.element.querySelectorAll('.sqt-journal-page-editor[data-page-uuid]')) {
      const pageUuid = container.dataset.pageUuid;

      // Raw HTML is stored in an inert <template> so Handlebars can emit it
      // without it being parsed or executed as live DOM.
      const rawContent = container.querySelector('template.sqt-pm-seed')?.innerHTML ?? '';

      const pmEl = document.createElement('prose-mirror');
      pmEl.setAttribute('toggled', 'false');
      pmEl.setAttribute('collaborate', 'false');
      container.replaceChildren(pmEl);

      // Wait one task for connectedCallback to initialise the editor, then set content.
      await new Promise(r => setTimeout(r, 0));
      pmEl.value = rawContent;

      pmEl.addEventListener('change', () => saveToPage(pageUuid, pmEl.value ?? ''));
    }
  }

  // ── Double-click interactions ────────────────────────────────────────────

  async _onDblClick(event) {
    const questgiverEl = event.target.closest('.sqt-questgiver-zone .sqt-linked-entity');
    const locationEl   = event.target.closest('.sqt-location-zone .sqt-linked-entity');

    if (questgiverEl) {
      const uuid = this.quest?.questgiver?.uuid;
      if (!uuid) return;
      const actor = await fromUuid(uuid).catch(() => null);
      if (!actor) return;
      if (game.user.isGM) {
        actor.sheet?.render(true);
      } else {
        new ImagePopout({ src: actor.img, window: { title: actor.name } }).render(true);
      }
      return;
    }

    if (locationEl && game.user.isGM) {
      const uuid = this.quest?.location?.uuid;
      if (!uuid) return;
      const scene = await fromUuid(uuid).catch(() => null);
      if (scene) scene.view();
    }
  }

  // ── Auto-save ────────────────────────────────────────────────────────────

  /**
   * Save the form now if it holds unsaved edits. Anything that re-renders the
   * sheet calls this first, or the edits would be replaced by the stored text.
   */
  async _flush() {
    if (!this._dirty) return;
    this._dirty = false;
    await this._autoSave();
  }

  /** Save pending edits, then make one more change to the quest and show it. */
  async _change(updates) {
    await this._flush();
    this._saving = true;
    try {
      await QuestStore.update(this.questId, updates);
    } finally {
      this._saving = false;
    }
    this.render();
  }

  async _autoSave() {
    if (!game.user.isGM) return; // World settings are GM-only; non-GMs use sockets
    const form = this.element?.querySelector('form.sqt-sheet-form');
    if (!form || !this.quest) return; // closed, or the quest was deleted
    const data = this._getFormData(form);
    const prevStatus = this.quest.status;
    this._saving = true;
    try {
      const saved = await QuestStore.update(this.questId, data);
      this._seenUpdatedAt = saved.updatedAt;
    } finally {
      this._saving = false;
    }
    if (game.user.isGM &&
        data.status === QUEST_STATUS.COMPLETED &&
        prevStatus !== QUEST_STATUS.COMPLETED) {
      const { RewardDialog } = await import('./reward-dialog.js');
      new RewardDialog(this.questId).render(true);
    }
  }

  _getFormData(form) {
    const fd = new FormDataExtended(form);
    const obj = fd.object;

    // Build objectives from stored data, updating only what is present in the DOM.
    // Completion is saved by its own checkbox action, so it is left alone here: a
    // player may have ticked one off since this sheet was drawn.
    const objectives = (this.quest?.objectives ?? []).map(o => {
      const row    = form.querySelector(`.sqt-objective-row[data-objective-id="${o.id}"]`);
      const textEl = row?.querySelector('.sqt-obj-text');
      return textEl ? { ...o, text: textEl.value } : o;
    });

    // Currency
    const currency = {};
    form.querySelectorAll('.sqt-currency-input').forEach(input => {
      currency[input.dataset.key] = Number(input.value) || 0;
    });

    // name and status live in the sheet header outside the <form>, so read them directly.
    const nameEl   = this.element.querySelector('input[name="name"]');
    const statusEl = this.element.querySelector('select[name="status"]');

    // Reward items — preserve all fields, just update quantity from the input
    const currentItems = this.quest.rewards?.items ?? [];
    const items = [];
    form.querySelectorAll('.sqt-item-row[data-item-uuid]').forEach(row => {
      const uuid = row.dataset.itemUuid;
      const existing = currentItems.find(i => i.uuid === uuid);
      if (existing) {
        const qty = Number(row.querySelector('.sqt-item-qty')?.value) || 1;
        items.push({ ...existing, quantity: qty });
      }
    });

    return {
      name:        nameEl?.value   ?? this.quest.name,
      status:      statusEl?.value ?? this.quest.status,
      description: obj.description ?? this.quest.description,
      notes:       obj.notes     ?? this.quest.notes,
      objectives,
      'rewards.xp':       Number(obj['rewards.xp'])  || 0,
      'rewards.currency': currency,
      'rewards.items':    items,
    };
  }

  // ── Drag & Drop ──────────────────────────────────────────────────────────

  _onDragOver(event) {
    if (!canDropOnQuests()) return;
    const zone = event.target.closest('[data-drop-zone]');
    if (!zone) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    zone.classList.add('sqt-drop-hover');
  }

  _onDragLeave(event) {
    const zone = event.target.closest('[data-drop-zone]');
    if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove('sqt-drop-hover');
  }

  async _onDrop(event) {
    // Remove hover state
    this.element.querySelectorAll('.sqt-drop-hover').forEach(el => el.classList.remove('sqt-drop-hover'));
    if (!canDropOnQuests()) return;

    const zone = event.target.closest('[data-drop-zone]');
    if (!zone) return;
    event.preventDefault();

    let data;
    try {
      data = TextEditor.implementation.getDragEventData(event);
    } catch {
      return;
    }
    // The document has to belong in the zone it was dropped on
    const dropType = zone.dataset.dropZone;
    if (!data?.uuid || dropTypeFor(data.type) !== dropType) return;

    if (game.user.isGM) {
      await this._flush();
      await linkToQuest(this.questId, dropType, data.uuid);
      this.render();
    } else {
      this._askGM(SOCKET_TYPES.PLAYER_DROP, { dropType, uuid: data.uuid });
    }
  }

  /**
   * Players cannot write world data, so have the GM's client save their change.
   * @returns {boolean} False when no GM is connected to do it.
   */
  _askGM(type, data) {
    if (!game.users.activeGM) {
      ui.notifications.warn(game.i18n.localize('QUESTTRACKER.Errors.NoGM'));
      return false;
    }
    game.socket.emit(`module.${MODULE_ID}`, { type, questId: this.questId, userId: game.user.id, ...data });
    return true;
  }

  // ── Static action handlers ───────────────────────────────────────────────

  static async _onSave(event, target) {
    this.close(); // closing saves whatever is pending
  }

  static _onCancel(event, target) {
    this.close();
  }

  static async _onAddObjective(event, target) {
    await this._change(quest => ({
      objectives: [...(quest.objectives ?? []),
        { id: foundry.utils.randomID(), text: '', completed: false, hidden: true }],
    }));
  }

  static async _onRemoveObjective(event, target) {
    const id = target.closest('[data-objective-id]')?.dataset.objectiveId;
    if (!id) return;
    await this._change(quest => ({ objectives: (quest.objectives ?? []).filter(o => o.id !== id) }));
  }

  static async _onToggleObjectiveHidden(event, target) {
    const id = target.closest('[data-objective-id]')?.dataset.objectiveId;
    if (!id) return;
    await this._change(quest => ({
      objectives: (quest.objectives ?? []).map(o => (o.id === id ? { ...o, hidden: !o.hidden } : o)),
    }));
  }

  static async _onToggleObjective(event, target) {
    const completed = target.checked;
    const row = target.closest('[data-objective-id]');
    const id  = row?.dataset.objectiveId;
    if (!id) return;

    if (game.user.isGM) {
      await this._change(quest => ({
        objectives: (quest.objectives ?? []).map(o => (o.id === id ? { ...o, completed } : o)),
      }));
      return;
    }

    const minRole = game.settings.get(MODULE_ID, SETTINGS.SYSTEM_CONFIG).minObjectiveRole ?? 1;
    if (game.user.role < minRole || !this._askGM(SOCKET_TYPES.PLAYER_TOGGLE, { objectiveId: id, completed })) {
      target.checked = !completed; // put the checkbox back
      return;
    }
    // Shown at once — the GM's save confirms it via questDataRefresh
    row.classList.toggle('completed', completed);
  }

  static async _onRemoveQuestgiver(event, target) {
    await this._change({ questgiver: null });
  }

  static async _onRemoveLocation(event, target) {
    await this._change({ location: null });
  }

  static async _onRemoveJournal(event, target) {
    const uuid = target.closest('[data-journal-uuid]')?.dataset.journalUuid;
    if (!uuid) return;
    await this._change(quest => ({ journalEntries: (quest.journalEntries ?? []).filter(e => e.uuid !== uuid) }));
  }

  static async _onOpenJournal(event, target) {
    const uuid = target.closest('[data-journal-uuid]')?.dataset.journalUuid;
    if (!uuid) return;
    const doc = await fromUuid(uuid).catch(() => null);
    if (doc) doc.sheet?.render(true);
  }

  static async _onRemoveRewardItem(event, target) {
    const uuid = target.closest('[data-item-uuid]')?.dataset.itemUuid;
    if (!uuid) return;
    await this._change(quest => ({
      'rewards.items': (quest.rewards?.items ?? []).filter(i => i.uuid !== uuid),
    }));
  }

  static _onRollLootRoller(event, target) {
    window.LootRoller.openQuestRewards(async (items) => {
      if (!this.quest || !items.length) return;
      await this._change(quest => {
        const existing = quest.rewards?.items ?? [];
        const newItems = items
          .filter(item => item.uuid && !existing.some(e => e.uuid === item.uuid))
          .map(item => ({ uuid: item.uuid, name: item.name, img: item.img, quantity: 1 }));
        return newItems.length ? { 'rewards.items': [...existing, ...newItems] } : null;
      });
    });
  }

  static async _onPickImage(event, target) {
    const current = this.quest?.img ?? '';
    const fp = new FilePicker.implementation({
      type: 'image',
      current,
      callback: (path) => this._change({ img: path }),
    });
    fp.render(true);
  }

  static async _onDeleteQuest(event, target) {
    const quest = this.quest;
    if (!quest) return;
    const confirmed = await confirmDialog(
      game.i18n.localize('QUESTTRACKER.Confirm.DeleteQuest'),
      game.i18n.format('QUESTTRACKER.Confirm.DeleteQuestMessage', { name: quest.name }),
    );
    if (confirmed) {
      this._dirty = false;
      await QuestStore.delete(this.questId);
      this.close();
    }
  }
}
