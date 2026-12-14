/**
 * ExperimentManager controls the Pseudo-Haptics C/D Ratio Experiment protocol:
 * - Setup & counterbalancing (White/Black assignment by participant parity or toggle)
 * - Step 1: Free Exploration (White vs Black, λ = 0.75 vs 1.25)
 * - Step 2: 2AFC Weight Discrimination Task (24 randomized trials, Gray cubes, λ=1.0 vs {0.7..1.3})
 * - Step 3: Post-Debriefing Re-exploration (same White/Black setup as Step 1)
 * - Reaction time logging and automatic CSV export
 */

export const COMPARISON_CD_RATIOS = Object.freeze([0.7, 0.8, 0.9, 1.1, 1.2, 1.3]);
export const STANDARD_CD_RATIO = 1.0;
export const TRIALS_PER_LEVEL = 4; // 2 left, 2 right -> 6 * 4 = 24 trials
export const INTER_TRIAL_INTERVAL_MS = 1000;

export const CUBE_COLORS = Object.freeze({
  white: { hex: 0xffffff, edge: 0x71717a, label: '白 (#ffffff)' },
  black: { hex: 0x222222, edge: 0x71717a, label: '黒 (#222222)' },
  gray: { hex: 0x808080, edge: 0xd4d4d8, label: '灰 (#808080)' },
});

/**
 * Determine even/odd parity from participant ID digits (e.g., "P01" -> odd -> false, "P02" -> even -> true).
 * Returns true for even IDs, false for odd IDs or when no digits exist.
 * @param {string} participantId
 * @returns {boolean}
 */
export function isParticipantIdEven(participantId) {
  const match = String(participantId || '').match(/(\d+)/g);
  if (!match || match.length === 0) return false;
  const num = parseInt(match[match.length - 1], 10);
  return Number.isFinite(num) && num % 2 === 0;
}

/**
 * Compute Left/Right cube color and C/D ratio assignment for Step 1 & Step 3.
 * @param {Object} options
 * @param {boolean} [options.swapSides=false] Flip Left/Right positions
 * @param {boolean} [options.swapColorCd=false] Flip which color gets 0.75 vs 1.25
 * @returns {{left: Object, right: Object}}
 */
export function computeExplorationAssignment({ swapSides = false, swapColorCd = false } = {}) {
  const whiteCd = swapColorCd ? 1.25 : 0.75;
  const blackCd = swapColorCd ? 0.75 : 1.25;

  const whiteCube = {
    color: CUBE_COLORS.white.hex,
    edgeColor: CUBE_COLORS.white.edge,
    colorLabel: CUBE_COLORS.white.label,
    cdRatio: whiteCd,
  };
  const blackCube = {
    color: CUBE_COLORS.black.hex,
    edgeColor: CUBE_COLORS.black.edge,
    colorLabel: CUBE_COLORS.black.label,
    cdRatio: blackCd,
  };

  return swapSides
    ? { left: blackCube, right: whiteCube }
    : { left: whiteCube, right: blackCube };
}

/**
 * Generate 24 shuffled 2AFC trials:
 * 6 comparison levels × 4 repetitions (2 comparison-left, 2 comparison-right).
 * @returns {Array<Object>}
 */
export function generate2AFCTrials() {
  const trials = [];
  for (const level of COMPARISON_CD_RATIOS) {
    for (let rep = 0; rep < TRIALS_PER_LEVEL; rep++) {
      const comparisonSide = rep < TRIALS_PER_LEVEL / 2 ? 'left' : 'right';
      trials.push({
        comparisonSide,
        comparisonCdRatio: level,
        leftCdRatio: comparisonSide === 'left' ? level : STANDARD_CD_RATIO,
        rightCdRatio: comparisonSide === 'right' ? level : STANDARD_CD_RATIO,
      });
    }
  }

  // Fisher-Yates shuffle
  for (let i = trials.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [trials[i], trials[j]] = [trials[j], trials[i]];
  }
  return trials;
}

function escapeCsvCell(value) {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatDateYYYYMMDD(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export class ExperimentManager {
  /**
   * @param {Object} options
   * @param {import('./app.js').App} options.app
   * @param {Function} [options.onStateChange]
   */
  constructor({ app, onStateChange = null } = {}) {
    this.app = app;
    this.onStateChange = onStateChange;

    this.phase = 'setup'; // 'setup' | 'calibration' | 'step1' | 'step2' | 'step2_iti' | 'step2_complete' | 'step3'
    this.participantId = 'P01';
    this.swapSides = false;
    this.swapColorCd = false;
    this.configuredViaSetup = false;

    this.trials = [];
    this.currentTrialIndex = 0;
    this.trialStartTime = 0;
    this.records = [];
    this.lastCsvFilename = '';
    this._itiTimerId = null;
  }

  /**
   * Whether calibration settings (offsets, multipliers, stickiness, flipZ, presets)
   * must be locked because the experiment is actively running.
   * @returns {boolean}
   */
  isSettingsLocked() {
    return (
      this.phase === 'step1' ||
      this.phase === 'step2' ||
      this.phase === 'step2_iti' ||
      this.phase === 'step2_complete' ||
      this.phase === 'step3'
    );
  }

  /**
   * Reset state back to the Setup screen without touching mode.
   */
  resetToSetup() {
    this._clearItiTimer();
    this.phase = 'setup';
    this.configuredViaSetup = false;
    this.trials = [];
    this.currentTrialIndex = 0;
    this.trialStartTime = 0;
    this.records = [];
    this.app?.setSettingsLocked?.(false);
    this._notifyState();
  }

  /**
   * Enter pre-experiment Calibration phase where hand offsets & settings can be adjusted freely
   * with neutral Gray cubes (λ=1.0) before locking settings for the experiment.
   * @param {Object} [options]
   * @param {boolean} [options.fromSetup=false]
   */
  startCalibration({ fromSetup = false } = {}) {
    this._clearItiTimer();
    this.phase = 'calibration';
    this.configuredViaSetup = Boolean(fromSetup);
    this.app?.setSettingsLocked?.(false);
    this.app?.configureExperimentCubes({
      leftCdRatio: STANDARD_CD_RATIO,
      rightCdRatio: STANDARD_CD_RATIO,
      leftColor: CUBE_COLORS.gray.hex,
      rightColor: CUBE_COLORS.gray.hex,
      leftEdgeColor: CUBE_COLORS.gray.edge,
      rightEdgeColor: CUBE_COLORS.gray.edge,
    });
    this._notifyState();
  }

  /**
   * Start the experiment from the setup modal configuration.
   * @param {Object} config
   * @param {string} config.participantId
   * @param {'calibration'|'step1'|'step2'|'step3'} [config.startPhase='step1']
   * @param {boolean} [config.swapSides=false]
   * @param {boolean} [config.swapColorCd=false]
   */
  startExperiment({
    participantId = 'P01',
    startPhase = 'step1',
    swapSides = false,
    swapColorCd = false,
  } = {}) {
    this._clearItiTimer();
    this.participantId = String(participantId || 'P01').trim() || 'P01';
    this.swapSides = Boolean(swapSides);
    this.swapColorCd = Boolean(swapColorCd);
    this.records = [];
    this.lastCsvFilename = '';

    this.app?.unlockAudio?.();

    if (startPhase === 'calibration') {
      this.startCalibration({ fromSetup: true });
    } else if (startPhase === 'step2') {
      this.startStep2();
    } else if (startPhase === 'step3') {
      this.startStep3();
    } else {
      this.startStep1();
    }
  }

  /**
   * Step 1: Free Exploration with White/Black cubes (0.75 vs 1.25).
   */
  startStep1() {
    this._clearItiTimer();
    this.phase = 'step1';
    this.app?.setSettingsLocked?.(true);
    this._loadExplorationCubes();
    this._notifyState();
  }

  /**
   * Step 2: 24-trial 2AFC Weight Discrimination Task with identical Gray cubes.
   */
  startStep2() {
    this._clearItiTimer();
    this.app?.setSettingsLocked?.(true);
    this.trials = generate2AFCTrials();
    this.currentTrialIndex = 0;
    this.records = [];
    this._beginTrial(0);
  }

  /**
   * Step 3: Post-Debriefing Re-exploration with the exact same Step 1 setup.
   */
  startStep3() {
    this._clearItiTimer();
    this.phase = 'step3';
    this.app?.setSettingsLocked?.(true);
    this._loadExplorationCubes();
    this._notifyState();
  }

  /**
   * Advance from Calibration -> Step 1 (or Setup), Step 1 -> Step 2, Step 2 complete -> Step 3.
   */
  advancePhase() {
    if (this.phase === 'calibration') {
      if (this.configuredViaSetup) {
        this.startStep1();
      } else {
        this.resetToSetup();
      }
    } else if (this.phase === 'step1') {
      this.startStep2();
    } else if (this.phase === 'step2_complete') {
      this.startStep3();
    } else if (this.phase === 'step3') {
      this.resetToSetup();
    }
  }

  /**
   * Load White/Black exploration cubes for Step 1 and Step 3.
   * @private
   */
  _loadExplorationCubes() {
    const assignment = computeExplorationAssignment({
      swapSides: this.swapSides,
      swapColorCd: this.swapColorCd,
    });

    this.app?.configureExperimentCubes({
      leftCdRatio: assignment.left.cdRatio,
      rightCdRatio: assignment.right.cdRatio,
      leftColor: assignment.left.color,
      rightColor: assignment.right.color,
      leftEdgeColor: assignment.left.edgeColor,
      rightEdgeColor: assignment.right.edgeColor,
    });
  }

  /**
   * Begin a specific 2AFC trial in Step 2.
   * @param {number} index
   * @private
   */
  _beginTrial(index) {
    if (index >= this.trials.length) {
      this._completeStep2();
      return;
    }

    this.phase = 'step2';
    this.currentTrialIndex = index;
    const trial = this.trials[index];

    this.app?.configureExperimentCubes({
      leftCdRatio: trial.leftCdRatio,
      rightCdRatio: trial.rightCdRatio,
      leftColor: CUBE_COLORS.gray.hex,
      rightColor: CUBE_COLORS.gray.hex,
      leftEdgeColor: CUBE_COLORS.gray.edge,
      rightEdgeColor: CUBE_COLORS.gray.edge,
    });

    this.trialStartTime = performance.now();
    this._notifyState();
  }

  /**
   * Record participant's 2AFC judgment ('left' | 'right' is heavier) and start 1s ITI.
   * @param {'left'|'right'} selectedSide
   * @returns {boolean} True if accepted
   */
  submitResponse(selectedSide) {
    if (this.phase !== 'step2') return false;
    if (selectedSide !== 'left' && selectedSide !== 'right') return false;

    const trial = this.trials[this.currentTrialIndex];
    if (!trial) return false;

    const reactionTimeMs = Math.max(0, Math.round(performance.now() - this.trialStartTime));

    this.records.push({
      participant_id: this.participantId,
      trial_number: this.currentTrialIndex + 1,
      left_cd_ratio: trial.leftCdRatio,
      right_cd_ratio: trial.rightCdRatio,
      comparison_side: trial.comparisonSide,
      comparison_cd_ratio: trial.comparisonCdRatio,
      selected_heavier_side: selectedSide,
      selected_comparison: selectedSide === trial.comparisonSide ? 1 : 0,
      reaction_time_ms: reactionTimeMs,
    });

    // Release any held cube and enter 1-second inter-trial interval
    this.app?.clearHands();
    this.phase = 'step2_iti';
    this._notifyState();

    const nextIndex = this.currentTrialIndex + 1;
    this._clearItiTimer();
    this._itiTimerId = setTimeout(() => {
      this._itiTimerId = null;
      if (nextIndex >= this.trials.length) {
        this._completeStep2();
      } else {
        this._beginTrial(nextIndex);
      }
    }, INTER_TRIAL_INTERVAL_MS);

    return true;
  }

  /**
   * Complete Step 2, trigger automatic CSV download, and notify UI.
   * @private
   */
  _completeStep2() {
    this._clearItiTimer();
    this.phase = 'step2_complete';
    this.downloadCsv();
    this._notifyState();
  }

  /**
   * Build CSV string from recorded Step 2 trials.
   * @returns {string}
   */
  buildCsvContent() {
    const headers = [
      'participant_id',
      'trial_number',
      'left_cd_ratio',
      'right_cd_ratio',
      'comparison_side',
      'comparison_cd_ratio',
      'selected_heavier_side',
      'selected_comparison',
      'reaction_time_ms',
    ];

    const lines = [headers.join(',')];
    for (const row of this.records) {
      lines.push(headers.map((h) => escapeCsvCell(row[h])).join(','));
    }
    return lines.join('\n') + '\n';
  }

  /**
   * Download the recorded Step 2 trials as CSV (`experiment_P01_YYYYMMDD.csv`).
   */
  downloadCsv() {
    if (this.records.length === 0) return;

    const safeId = (this.participantId || 'P01').replace(/[^A-Za-z0-9_-]/g, '_');
    const filename = `experiment_${safeId}_${formatDateYYYYMMDD()}.csv`;
    this.lastCsvFilename = filename;

    const csv = this.buildCsvContent();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /**
   * Get current snapshot of experiment state for UI rendering.
   * @returns {Object}
   */
  getState() {
    const assignment = computeExplorationAssignment({
      swapSides: this.swapSides,
      swapColorCd: this.swapColorCd,
    });
    return {
      phase: this.phase,
      settingsLocked: this.isSettingsLocked(),
      configuredViaSetup: this.configuredViaSetup,
      participantId: this.participantId,
      swapSides: this.swapSides,
      swapColorCd: this.swapColorCd,
      assignment,
      trialNumber: this.currentTrialIndex + 1,
      totalTrials: this.trials.length || 24,
      currentTrial: this.trials[this.currentTrialIndex] || null,
      recordsCount: this.records.length,
      lastCsvFilename: this.lastCsvFilename,
    };
  }

  _clearItiTimer() {
    if (this._itiTimerId !== null) {
      clearTimeout(this._itiTimerId);
      this._itiTimerId = null;
    }
  }

  _notifyState() {
    if (typeof this.onStateChange === 'function') {
      this.onStateChange(this.getState());
    }
  }

  dispose() {
    this._clearItiTimer();
  }
}
