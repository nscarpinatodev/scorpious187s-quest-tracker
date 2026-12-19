/**
 * System-specific reward configuration presets.
 *
 * How each game system stores XP and currency lives in the shared library
 * (scorpious187s-lib), which keeps one catalog of per-system facts for the
 * whole module family. This file adapts that catalog to the reward-preset
 * shape the tracker works with:
 *
 *   { id, label, xpEnabled, currencyEnabled,
 *     currency: [{ key, label, conversion }],
 *     applyXP(actor, amount) | null,
 *     applyCurrency(actor, { key: amount }) | null }
 */
import {
  SYSTEM_PRESETS, getSystemPreset as getLibPreset, getSystemPresetList as getLibPresetList,
  detectSystemId, applyXP, applyCoins,
} from '../lib.js';

/** The agnostic preset: the GM defines currencies by hand; nothing is written to actors. */
const CUSTOM = {
  id: 'custom',
  label: SYSTEM_PRESETS.custom.label,
  xpEnabled: false,
  currencyEnabled: false,
  currency: [],
  applyXP: null,
  applyCurrency: null,
};

/** True when the library knows how to award XP or currency in this system. */
const hasRewards = preset => preset.id !== 'custom' && !!(preset.xp || preset.currency);

/** A library system preset → the tracker's reward preset. */
function toRewardPreset(preset) {
  if (!hasRewards(preset)) return CUSTOM;
  return {
    id: preset.id,
    label: preset.label,
    xpEnabled: !!preset.xp,
    currencyEnabled: !!preset.currency,
    currency: (preset.currency?.denominations ?? [])
      .map(d => ({ key: d.key, label: d.label, conversion: d.value })),
    applyXP: preset.xp ? (actor, amount) => applyXP(actor, amount, preset) : null,
    applyCurrency: preset.currency ? (actor, coins) => applyCoins(actor, coins, preset) : null,
  };
}

export function getSystemPreset(id) {
  return toRewardPreset(getLibPreset(id ?? 'custom'));
}

export function getSystemPresetList() {
  return [
    { id: CUSTOM.id, label: CUSTOM.label },
    ...getLibPresetList(hasRewards),
  ];
}

/**
 * Auto-detect the system and return the matching preset ID.
 */
export function detectSystemPreset() {
  const id = detectSystemId();
  return SYSTEM_PRESETS[id] && hasRewards(SYSTEM_PRESETS[id]) ? id : 'custom';
}
