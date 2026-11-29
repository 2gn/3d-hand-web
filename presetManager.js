/**
 * Preset Manager for Hand Movement Multipliers & Position Offsets.
 * Persists custom presets and active calibration in localStorage.
 */
const STORAGE_KEY = '3d_hand_multiplier_presets';
const ACTIVE_KEY = '3d_hand_active_multipliers';

export const DEFAULT_PRESETS = Object.freeze([
  {
    id: 'default',
    name: 'Default (1.0x, 0m)',
    values: { x: 1.0, y: 1.0, z: 1.0 },
    offsets: { x: 0.0, y: 0.0, z: 0.0 },
  },
  {
    id: 'subtle',
    name: 'Subtle Precision (0.6x)',
    values: { x: 0.6, y: 0.6, z: 0.6 },
    offsets: { x: 0.0, y: 0.0, z: 0.0 },
  },
  {
    id: 'reach',
    name: 'Wide Reach (2.0x)',
    values: { x: 2.0, y: 2.0, z: 2.0 },
    offsets: { x: 0.0, y: 0.0, z: 0.0 },
  },
  {
    id: 'lowdesk',
    name: 'Floor / Low Reach',
    values: { x: 1.5, y: 1.6, z: 1.5 },
    offsets: { x: 0.0, y: -0.35, z: 0.2 },
  },
  {
    id: 'zboost',
    name: 'Z-Depth Boost (3.0x)',
    values: { x: 1.2, y: 1.2, z: 3.0 },
    offsets: { x: 0.0, y: 0.0, z: 0.25 },
  },
]);

export class PresetManager {
  constructor() {
    this.customPresets = this.loadCustomPresets();
  }

  /**
   * Load custom saved presets from localStorage.
   * @returns {Array<Object>}
   */
  loadCustomPresets() {
    try {
      const data = localStorage.getItem(STORAGE_KEY);
      if (data) {
        const parsed = JSON.parse(data);
        return parsed.map((p) => ({
          ...p,
          offsets: p.offsets || { x: 0.0, y: 0.0, z: 0.0 },
        }));
      }
      return [];
    } catch (e) {
      console.warn('Failed to load presets from localStorage:', e);
      return [];
    }
  }

  /**
   * Persist custom presets to localStorage.
   */
  saveCustomPresets() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.customPresets));
    } catch (e) {
      console.warn('Failed to save presets to localStorage:', e);
    }
  }

  /**
   * Load last active calibration from localStorage.
   * @returns {{values: {x: number, y: number, z: number}, offsets: {x: number, y: number, z: number}}|null}
   */
  loadActiveState() {
    try {
      const data = localStorage.getItem(ACTIVE_KEY);
      if (data) {
        const parsed = JSON.parse(data);
        if (parsed?.values) {
          return {
            values: parsed.values,
            offsets: parsed.offsets || { x: 0.0, y: 0.0, z: 0.0 },
          };
        } else if (typeof parsed?.x === 'number') {
          // Legacy format migration
          return {
            values: parsed,
            offsets: { x: 0.0, y: 0.0, z: 0.0 },
          };
        }
      }
    } catch (e) {
      console.warn('Failed to load active calibration from localStorage:', e);
    }
    return null;
  }

  /**
   * Save current active calibration to localStorage.
   * @param {{x: number, y: number, z: number}} values Multipliers
   * @param {{x: number, y: number, z: number}} offsets Baseline offsets
   */
  saveActiveState(values, offsets) {
    try {
      localStorage.setItem(
        ACTIVE_KEY,
        JSON.stringify({
          values,
          offsets: offsets || { x: 0.0, y: 0.0, z: 0.0 },
        })
      );
    } catch (e) {
      // ignore
    }
  }

  /**
   * Save a new custom preset.
   * @param {string} name
   * @param {{x: number, y: number, z: number}} values
   * @param {{x: number, y: number, z: number}} offsets
   * @returns {Object}
   */
  addPreset(name, values, offsets = { x: 0, y: 0, z: 0 }) {
    const cleanName = (name || '').trim() || `Preset ${this.customPresets.length + 1}`;
    const newPreset = {
      id: 'custom_' + Date.now(),
      name: cleanName,
      values: {
        x: Math.round(values.x * 10) / 10,
        y: Math.round(values.y * 10) / 10,
        z: Math.round(values.z * 10) / 10,
      },
      offsets: {
        x: Math.round((offsets.x || 0) * 100) / 100,
        y: Math.round((offsets.y || 0) * 100) / 100,
        z: Math.round((offsets.z || 0) * 100) / 100,
      },
    };
    this.customPresets.push(newPreset);
    this.saveCustomPresets();
    return newPreset;
  }

  /**
   * Delete a custom preset by ID.
   * @param {string} id
   */
  deletePreset(id) {
    this.customPresets = this.customPresets.filter((p) => p.id !== id);
    this.saveCustomPresets();
  }

  /**
   * Find a preset by its unique ID.
   * @param {string} id
   * @returns {Object|null}
   */
  getPresetById(id) {
    return (
      DEFAULT_PRESETS.find((p) => p.id === id) ||
      this.customPresets.find((p) => p.id === id) ||
      null
    );
  }

  /**
   * Check if current calibration matches any existing preset.
   * @param {{x: number, y: number, z: number}} values
   * @param {{x: number, y: number, z: number}} [offsets]
   * @returns {string|null} ID of matching preset or null
   */
  findMatchingPresetId(values, offsets = null) {
    const match = (p) => {
      const matchValues =
        Math.abs(p.values.x - values.x) < 0.05 &&
        Math.abs(p.values.y - values.y) < 0.05 &&
        Math.abs(p.values.z - values.z) < 0.05;

      if (!offsets) return matchValues;

      const pOffsets = p.offsets || { x: 0, y: 0, z: 0 };
      const matchOffsets =
        Math.abs(pOffsets.x - offsets.x) < 0.05 &&
        Math.abs(pOffsets.y - offsets.y) < 0.05 &&
        Math.abs(pOffsets.z - offsets.z) < 0.05;

      return matchValues && matchOffsets;
    };

    const foundDefault = DEFAULT_PRESETS.find(match);
    if (foundDefault) return foundDefault.id;

    const foundCustom = this.customPresets.find(match);
    if (foundCustom) return foundCustom.id;

    return null;
  }
}
