import { MODULE_ID, LIB_ID, SETTINGS, SOCKET_TYPES } from '../constants.js';
import { getSystemPreset, getSystemPresetList } from '../data/system-presets.js';
import { THEME_CATEGORIES, getTheme } from '../data/theme-presets.js';
import { ThemeManager } from '../theme-manager.js';

// Every color variable the Custom Theme can override, grouped for the settings
// panel, with a hint describing what each one actually changes in the UI.
const CUSTOM_VAR_GROUPS = [
  {
    label: 'Backgrounds',
    fields: [
      { varName: '--sqt-bg-primary',    label: 'Primary Background',   hint: 'Main window background' },
      { varName: '--sqt-bg-secondary',  label: 'Secondary Background', hint: 'Section panels and footers' },
      { varName: '--sqt-bg-header',     label: 'Header Background',    hint: 'Window title bar and tab bar' },
      { varName: '--sqt-bg-item',       label: 'List Item Background', hint: 'Quest rows and list entries' },
      { varName: '--sqt-bg-item-hover', label: 'List Item Hover',      hint: 'Quest rows under the mouse' },
    ],
  },
  {
    label: 'Text',
    fields: [
      { varName: '--sqt-text-primary',   label: 'Primary Text',   hint: 'Main body text' },
      { varName: '--sqt-text-secondary', label: 'Secondary Text', hint: 'Hints, descriptions, and muted labels' },
      { varName: '--sqt-text-header',    label: 'Header Text',    hint: 'Window title and section headings' },
    ],
  },
  {
    label: 'Accent & Borders',
    fields: [
      { varName: '--sqt-accent',       label: 'Accent',       hint: 'Highlights, active tab, icons, and links' },
      { varName: '--sqt-accent-hover', label: 'Accent Hover', hint: 'Accent elements under the mouse' },
      { varName: '--sqt-border',       label: 'Border',       hint: 'Panel and input outlines' },
      { varName: '--sqt-border-light', label: 'Light Border', hint: 'Subtle inner dividers' },
    ],
  },
  {
    label: 'Buttons & Badges',
    fields: [
      { varName: '--sqt-btn-bg',     label: 'Button Background', hint: 'Primary button fill' },
      { varName: '--sqt-btn-text',   label: 'Button Text',       hint: 'Primary button label' },
      { varName: '--sqt-btn-hover',  label: 'Button Hover',      hint: 'Primary button under the mouse' },
      { varName: '--sqt-badge-bg',   label: 'Badge Background',  hint: 'Status pill fill' },
      { varName: '--sqt-badge-text', label: 'Badge Text',        hint: 'Status pill label' },
    ],
  },
  {
    label: 'Quest Status Colors',
    fields: [
      { varName: '--sqt-inactive-col',  label: 'Inactive',  hint: 'Inactive quest markers and badges' },
      { varName: '--sqt-available-col', label: 'Available', hint: 'Available quest markers and badges' },
      { varName: '--sqt-active-col',    label: 'Active',    hint: 'Active quest markers and badges' },
      { varName: '--sqt-completed-col', label: 'Completed', hint: 'Completed quest markers and badges' },
      { varName: '--sqt-failed-col',    label: 'Failed',    hint: 'Failed quest markers and badges' },
    ],
  },
];

/** This module's --sqt-* variable names → the library's --s187-* names. */
const canonical = varName => '--s187-' + varName.slice('--sqt-'.length);

/** A color input only takes #rrggbb; some themes use the short #rgb form. */
function toHex6(color) {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  if (/^#[0-9a-f]{3}$/i.test(color)) return '#' + [...color.slice(1)].map(c => c + c).join('');
  return '#888888';
}

const FONT_OPTIONS = [
  { value: '',                                                                   label: 'Theme Default' },
  { value: "'Palatino Linotype', 'Book Antiqua', Palatino, serif",               label: 'Palatino' },
  { value: "'Georgia', 'Times New Roman', serif",                                label: 'Georgia' },
  { value: "'Times New Roman', serif",                                           label: 'Times New Roman' },
  { value: "'Segoe UI', Arial, sans-serif",                                      label: 'Segoe UI' },
  { value: "'Trebuchet MS', Arial, sans-serif",                                  label: 'Trebuchet MS' },
  { value: "'Franklin Gothic Medium', 'Arial Narrow Bold', sans-serif",          label: 'Franklin Gothic' },
  { value: "'Arial Narrow', Arial, sans-serif",                                  label: 'Arial Narrow' },
  { value: "'Arial Black', Impact, sans-serif",                                  label: 'Arial Black' },
  { value: "Impact, 'Arial Narrow Bold', sans-serif",                            label: 'Impact' },
  { value: "'Courier New', 'Lucida Console', monospace",                         label: 'Courier New (Mono)' },
];

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class SystemConfigApp extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: 'sqt-system-config',
    classes: ['sqt-window', 'sqt-config'],
    tag: 'div',
    window: {
      frame: true,
      positioned: true,
      title: 'QUESTTRACKER.Settings.Title',
      icon: 'fas fa-cog',
      minimizable: false,
      resizable: true,
    },
    position: { width: 946, height: 1001 },
    actions: {
      save:             SystemConfigApp._onSave,
      cancel:           SystemConfigApp._onCancel,
      loadPreset:       SystemConfigApp._onLoadPreset,
      addCurrency:      SystemConfigApp._onAddCurrency,
      removeCurrency:   SystemConfigApp._onRemoveCurrency,
      previewTheme:     SystemConfigApp._onPreviewTheme,
    },
  };

  static PARTS = {
    config: {
      template: `modules/${MODULE_ID}/templates/system-config.hbs`,
      scrollable: ['.sqt-config-body'],
    },
  };

  /** True once a custom color was edited, so saving should store them. */
  _customEdited = false;

  async _prepareContext(options) {
    const ctx        = await super._prepareContext(options);
    const sysConfig  = game.settings.get(MODULE_ID, SETTINGS.SYSTEM_CONFIG);
    const themeId    = ThemeManager.activeThemeId();
    const customVars = game.settings.get(LIB_ID, 'customTheme') ?? {};
    const notifPrefs = game.settings.get(MODULE_ID, SETTINGS.NOTIFICATIONS);

    const currentPreset = getSystemPreset(sysConfig.preset);
    const currency = sysConfig.currency?.length
      ? sysConfig.currency
      : currentPreset.currency ?? [];

    const fontHeading = sysConfig.fontHeading ?? '';
    const fontBody    = sysConfig.fontBody    ?? '';

    // Fonts registered in Foundry's font system (user-added custom fonts + module fonts)
    const foundryFontOptions = Object.keys(CONFIG.fontDefinitions ?? {})
      .filter(name => name?.trim())
      .sort((a, b) => a.localeCompare(b))
      .map(name => ({ value: `'${name}'`, label: name }));

    const minObjectiveRole = sysConfig.minObjectiveRole ?? 1;
    const dragPermission   = sysConfig.dragPermission   ?? 'gm';

    const roleOptions = [
      { value: 1, label: game.i18n.localize('USER.RolePlayer')    || 'Player' },
      { value: 2, label: game.i18n.localize('USER.RoleTrusted')   || 'Trusted Player' },
      { value: 3, label: game.i18n.localize('USER.RoleAssistant') || 'Assistant GM' },
      { value: 4, label: game.i18n.localize('USER.RoleGamemaster')|| 'Game Master' },
    ];

    const dragPermissionOptions = [
      { value: 'gm',      label: 'GM Only' },
      { value: 'trusted', label: 'Trusted Player+' },
      { value: 'player',  label: 'All Players' },
    ];

    // Seed each custom color from the saved override, falling back to the
    // active theme's value so switching to Custom starts from a working palette.
    // Both use the library's --s187-* names; the library holds the saved colors,
    // which its own theme editor may have changed too.
    const activeThemeVars = getTheme(themeId).vars ?? {};
    const customVarGroups = CUSTOM_VAR_GROUPS.map(group => ({
      label: group.label,
      fields: group.fields.map(f => ({
        ...f,
        value: toHex6(customVars[canonical(f.varName)] ?? activeThemeVars[canonical(f.varName)]),
      })),
    }));

    return {
      ...ctx,
      sysConfig,
      themeId,
      notifPrefs,
      currency,
      fontHeading,
      fontBody,
      fontOptions: FONT_OPTIONS,
      foundryFontOptions,
      systemPresets: getSystemPresetList(),
      themeCategories: THEME_CATEGORIES,
      minObjectiveRole,
      dragPermission,
      roleOptions,
      dragPermissionOptions,
      customVarGroups,
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    ThemeManager.applyToElement(this.element, context.themeId);

    // Preset selector change
    const presetSel = this.element.querySelector('#sqt-system-preset');
    presetSel?.addEventListener('change', () => {
      const presetId = presetSel.value;
      this._fillFromPreset(presetId);
    });

    // Keep each color picker and its hex text field in sync (both directions)
    this.element.querySelectorAll('.sqt-custom-var-row').forEach(row => {
      const picker = row.querySelector('.sqt-custom-var');
      const hex    = row.querySelector('.sqt-custom-var-hex');
      if (!picker || !hex) return;
      picker.addEventListener('input', () => {
        hex.value = picker.value;
        this._customEdited = true;
      });
      hex.addEventListener('change', () => {
        const v = hex.value.trim();
        if (/^#[0-9a-fA-F]{6}$/.test(v)) {
          picker.value = v;
          this._customEdited = true;
        } else hex.value = picker.value; // revert invalid input
      });
    });
  }

  _onClose(options) {
    super._onClose(options);
    ThemeManager.apply(); // drop a preview that was not saved
  }

  _fillFromPreset(presetId) {
    const preset = getSystemPreset(presetId);
    const xpCheck  = this.element.querySelector('#sqt-xp-enabled');
    const curCheck = this.element.querySelector('#sqt-currency-enabled');
    if (xpCheck)  xpCheck.checked  = preset.xpEnabled;
    if (curCheck) curCheck.checked = preset.currencyEnabled;

    // Rebuild currency rows
    const container = this.element.querySelector('#sqt-currency-list');
    if (!container) return;
    container.innerHTML = '';
    for (const cur of (preset.currency ?? [])) {
      container.appendChild(this._buildCurrencyRow(cur));
    }
  }

  _buildCurrencyRow({ key = '', label = '', conversion = 1 } = {}) {
    const row = document.createElement('div');
    row.className = 'sqt-currency-row';
    row.innerHTML = `
      <input type="text" class="sqt-cur-key"   placeholder="gp"   maxlength="8">
      <input type="text" class="sqt-cur-label" placeholder="Gold">
      <input type="number" class="sqt-cur-conv" placeholder="1.0" step="0.01" min="0">
      <button type="button" data-action="removeCurrency" class="sqt-icon-btn sqt-sm sqt-danger" title="Remove">
        <i class="fas fa-trash"></i>
      </button>`;
    row.querySelector('.sqt-cur-key').value   = key;
    row.querySelector('.sqt-cur-label').value = label;
    row.querySelector('.sqt-cur-conv').value  = conversion;
    return row;
  }

  _gatherFormData() {
    const el = this.element;

    const currency = [];
    el.querySelectorAll('.sqt-currency-row').forEach(row => {
      const key   = row.querySelector('.sqt-cur-key')?.value.trim();
      const label = row.querySelector('.sqt-cur-label')?.value.trim();
      const conv  = parseFloat(row.querySelector('.sqt-cur-conv')?.value) || 1;
      if (key) currency.push({ key, label, conversion: conv });
    });

    return {
      system: {
        preset:             el.querySelector('#sqt-system-preset')?.value    ?? 'custom',
        xpEnabled:          el.querySelector('#sqt-xp-enabled')?.checked     ?? false,
        currencyEnabled:    el.querySelector('#sqt-currency-enabled')?.checked ?? false,
        currency,
        fontHeading:        el.querySelector('#sqt-font-heading')?.value     ?? '',
        fontBody:           el.querySelector('#sqt-font-body')?.value        ?? '',
        minObjectiveRole:   parseInt(el.querySelector('#sqt-min-objective-role')?.value ?? '1', 10),
        dragPermission:     el.querySelector('#sqt-drag-permission')?.value  ?? 'gm',
        autoShowTracker:    el.querySelector('#sqt-auto-tracker')?.checked   ?? false,
      },
      theme:   el.querySelector('#sqt-theme-select')?.value,
      notifs: {
        questNoteEnabled: el.querySelector('#sqt-note-enabled')?.checked ?? true,
      },
      customVars: this._gatherCustomVars(),
    };
  }

  /** Re-key { --sqt-*: value } onto the library's --s187-* names. */
  _canonicalVars(vars) {
    return Object.fromEntries(Object.entries(vars).map(([k, v]) => [canonical(k), v]));
  }

  _gatherCustomVars() {
    const vars = {};
    this.element.querySelectorAll('.sqt-custom-var').forEach(input => {
      const key = input.dataset.var;
      const val = input.value.trim();
      if (key && val) vars[key] = val;
    });
    return vars;
  }

  // ── Action handlers ──────────────────────────────────────────────────────

  static async _onSave(event, target) {
    const data = this._gatherFormData();

    await game.settings.set(MODULE_ID, SETTINGS.SYSTEM_CONFIG, data.system);

    await game.settings.set(MODULE_ID, SETTINGS.NOTIFICATIONS, data.notifs);

    // Save custom vars before theme so the onChange hook reads the latest custom vars.
    // The library's settings are the family-wide authority; this module's own
    // settings are kept as mirrors for older sibling releases that read them.
    // Written only when edited or first put to use, and over what is there: the
    // library's custom theme also holds values this window does not show.
    const savedVars = game.settings.get(LIB_ID, 'customTheme') ?? {};
    const firstUse  = data.theme === 'custom' && !Object.keys(savedVars).length;
    if (this._customEdited || firstUse) {
      await game.settings.set(LIB_ID, 'customTheme', { ...savedVars, ...this._canonicalVars(data.customVars) });
      await game.settings.set(MODULE_ID, SETTINGS.CUSTOM_THEME, data.customVars);
    }

    if (data.theme) {
      await game.settings.set(LIB_ID, 'theme', data.theme);
      await game.settings.set(MODULE_ID, SETTINGS.THEME, data.theme);
    }

    ThemeManager.apply(data.theme);

    ui.notifications.info(game.i18n.localize('QUESTTRACKER.Settings.Saved'));
    this.close();
  }

  static _onCancel(event, target) {
    this.close();
  }

  static _onLoadPreset(event, target) {
    const presetSel = this.element.querySelector('#sqt-system-preset');
    if (presetSel) this._fillFromPreset(presetSel.value);
  }

  static _onAddCurrency(event, target) {
    const container = this.element.querySelector('#sqt-currency-list');
    if (container) container.appendChild(this._buildCurrencyRow());
  }

  static _onRemoveCurrency(event, target) {
    target.closest('.sqt-currency-row')?.remove();
  }

  static _onPreviewTheme(event, target) {
    const themeId = this.element.querySelector('#sqt-theme-select')?.value;
    if (themeId === 'custom') {
      const saved = game.settings.get(LIB_ID, 'customTheme') ?? {};
      ThemeManager.previewVars({ ...saved, ...this._canonicalVars(this._gatherCustomVars()) });
    } else if (themeId) ThemeManager.apply(themeId);
  }
}
