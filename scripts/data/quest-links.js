import { MODULE_ID, SETTINGS, DROP_TYPES } from '../constants.js';
import { resolveUuid } from '../helpers.js';
import { QuestStore } from './quest-store.js';

/** May this user drop actors, scenes, items and journals onto quests? */
export function canDropOnQuests(user = game.user) {
  if (!user) return false;
  if (user.isGM) return true;
  const perm = game.settings.get(MODULE_ID, SETTINGS.SYSTEM_CONFIG).dragPermission ?? 'gm';
  if (perm === 'player')  return true;
  if (perm === 'trusted') return user.role >= CONST.USER_ROLES.TRUSTED;
  return false;
}

/** The kind of document each drop type takes. */
const DOCUMENT_NAMES = {
  [DROP_TYPES.QUESTGIVER]:  'Actor',
  [DROP_TYPES.LOCATION]:    'Scene',
  [DROP_TYPES.REWARD_ITEM]: 'Item',
  [DROP_TYPES.JOURNAL]:     'JournalEntry',
};

/** The drop type a dragged document belongs to, or null. */
export function dropTypeFor(documentName) {
  return Object.keys(DOCUMENT_NAMES).find(type => DOCUMENT_NAMES[type] === documentName) ?? null;
}

/** A scene's background image. v14 keeps it on the scene's levels. */
function sceneImage(scene) {
  return ('initialLevel' in scene ? scene.initialLevel?.background?.src : scene.background?.src) ?? '';
}

/**
 * Link a document to a quest. Writes world data, so it runs on a GM client; a
 * player's drop is sent to the GM over the socket.
 * @param {string} questId
 * @param {string} dropType   One of DROP_TYPES
 * @param {string} uuid
 */
export async function linkToQuest(questId, dropType, uuid) {
  const doc = await resolveUuid(uuid);
  if (!doc || doc.documentName !== DOCUMENT_NAMES[dropType]) return;

  await QuestStore.update(questId, quest => {
    switch (dropType) {
      case DROP_TYPES.QUESTGIVER:
        return { questgiver: { uuid: doc.uuid, name: doc.name, img: doc.img } };

      case DROP_TYPES.LOCATION:
        return { location: { uuid: doc.uuid, name: doc.name, img: sceneImage(doc) } };

      case DROP_TYPES.REWARD_ITEM: {
        const items = quest.rewards?.items ?? [];
        if (items.some(i => i.uuid === doc.uuid)) return null;
        return { 'rewards.items': [...items, { uuid: doc.uuid, name: doc.name, img: doc.img, quantity: 1 }] };
      }

      case DROP_TYPES.JOURNAL: {
        const entries = quest.journalEntries ?? [];
        if (entries.some(e => e.uuid === doc.uuid)) return null;
        return { journalEntries: [...entries, { uuid: doc.uuid, name: doc.name }] };
      }
    }
    return null;
  });
}
