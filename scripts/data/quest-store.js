import { MODULE_ID, SETTINGS, QUEST_STATUS, DEFAULT_QUEST_IMG } from '../constants.js';

/**
 * Central data store for all quest objects.
 * Quests are persisted as a world-scope module setting.
 */
export class QuestStore {

  /** Tail of the write queue. */
  static #pending = Promise.resolve();

  /**
   * Run a read-modify-write after every earlier one has been saved. All quests
   * share one setting, so two overlapping writes would each save their own copy
   * and the first change would be lost.
   */
  static #enqueue(fn) {
    const run = QuestStore.#pending.then(fn);
    QuestStore.#pending = run.catch(() => {});
    return run;
  }

  /** @returns {Record<string, object>} Map of questId → quest object */
  static getAll() {
    return game.settings.get(MODULE_ID, SETTINGS.QUESTS) ?? {};
  }

  /** @returns {object|undefined} */
  static get(id) {
    return QuestStore.getAll()[id];
  }

  /** @returns {object[]} All quests as array, sorted by sort then createdAt */
  static list() {
    return Object.values(QuestStore.getAll())
      .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.createdAt - b.createdAt);
  }

  /** @returns {object[]} */
  static listByStatus(status) {
    return QuestStore.list().filter(q => q.status === status);
  }

  /**
   * Create a new quest.
   * @param {Partial<object>} data
   * @returns {Promise<object>} The created quest
   */
  static async create(data = {}) {
    return QuestStore.#enqueue(async () => {
      const id = foundry.utils.randomID();
      const quest = QuestStore._buildDefault(id, data);
      await game.settings.set(MODULE_ID, SETTINGS.QUESTS, { ...QuestStore.getAll(), [id]: quest });
      Hooks.callAll('sqt.questCreated', quest);
      return quest;
    });
  }

  /**
   * Update an existing quest.
   * @param {string} id
   * @param {Partial<object>|((quest: object) => Partial<object>|null)} updates
   *   The changes, or a function that works them out from the quest as it stands
   *   when the write runs. Use the function form for anything derived from the
   *   current value, such as adding to a list. Returning null changes nothing.
   * @returns {Promise<object>} The updated quest
   */
  static async update(id, updates) {
    return QuestStore.#enqueue(async () => {
      const all = { ...QuestStore.getAll() };
      const prev = all[id];
      if (!prev) throw new Error(`Quest ${id} not found`);
      const changes = typeof updates === 'function' ? updates(prev) : updates;
      if (!changes) return prev;

      const quest = foundry.utils.mergeObject(prev, changes, { inplace: false });
      quest.updatedAt = Date.now();
      all[id] = quest;
      await game.settings.set(MODULE_ID, SETTINGS.QUESTS, all);
      Hooks.callAll('sqt.questUpdated', quest);
      if (quest.status !== prev.status &&
          (quest.status === QUEST_STATUS.AVAILABLE || quest.status === QUEST_STATUS.ACTIVE)) {
        Hooks.callAll('sqt.questBecameVisible', id, quest.status);
      }
      return quest;
    });
  }

  /**
   * Delete a quest.
   * @param {string} id
   */
  static async delete(id) {
    return QuestStore.#enqueue(async () => {
      const { [id]: quest, ...rest } = QuestStore.getAll();
      if (!quest) return;
      await game.settings.set(MODULE_ID, SETTINGS.QUESTS, rest);
      Hooks.callAll('sqt.questDeleted', id, quest);
    });
  }

  /**
   * Set quest status with special handling for transitions.
   * @param {string} id
   * @param {string} status
   */
  static async setStatus(id, status) {
    const updates = { status };
    if (status === QUEST_STATUS.COMPLETED) updates.completedAt = Date.now();
    if (status === QUEST_STATUS.FAILED) updates.failedAt = Date.now();
    return QuestStore.update(id, updates);
  }

  /** Build a fully-defaulted quest object */
  static _buildDefault(id, overrides = {}) {
    return foundry.utils.mergeObject({
      id,
      name: game.i18n.localize('QUESTTRACKER.Quest.Name'),
      status: QUEST_STATUS.INACTIVE,
      description: '',
      objectives: [],
      notes: '',
      img: DEFAULT_QUEST_IMG,
      questgiver: null,
      location: null,
      journalEntries: [],
      rewards: {
        xp: 0,
        currency: {},
        items: [],
      },
      sort: Date.now(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      completedAt: null,
      failedAt: null,
    }, overrides, { inplace: false });
  }

  /** Migrate legacy data structures if needed (world write, so one GM only). */
  static async migrate() {
    const all = foundry.utils.deepClone(QuestStore.getAll());
    let dirty = false;
    for (const quest of Object.values(all)) {
      if (!quest.rewards) {
        quest.rewards = { xp: 0, currency: {}, items: [] };
        dirty = true;
      }
      if (!quest.objectives) {
        quest.objectives = [];
        dirty = true;
      }
      if (!quest.journalEntries) {
        quest.journalEntries = [];
        dirty = true;
      }
    }
    if (dirty) await game.settings.set(MODULE_ID, SETTINGS.QUESTS, all);
  }
}
