/**
 * Supported metrics. Values are stored in one canonical unit per metric so
 * charts and comparisons never mix units; the app converts for display.
 *
 * `possible` ranges only reject values that cannot be real (typos such as a
 * weight of 700 kg). They are NOT clinical reference ranges and must never be
 * shown to patients as "normal". Reference ranges and alerts need values
 * approved by a clinician (see README).
 */

export const METRIC_TYPES = [
  'BLOOD_PRESSURE',
  'BLOOD_GLUCOSE',
  'WEIGHT',
  'HEIGHT',
  'TEMPERATURE',
  'PULSE',
  'SPO2',
] as const;
export type MetricType = (typeof METRIC_TYPES)[number];

export const GLUCOSE_CONTEXTS = ['FASTING', 'BEFORE_MEAL', 'AFTER_MEAL', 'RANDOM', 'BEDTIME'] as const;

interface MetricDefinition {
  canonicalUnit: string;
  /** Accepted input units and how to convert each to the canonical unit. */
  units: Record<string, (v: number) => number>;
  /** Physically possible range, in the canonical unit. */
  possible: [number, number];
  /** Second value (blood pressure diastolic), canonical unit. */
  second?: { name: string; possible: [number, number] };
  decimals: number;
  contexts?: readonly string[];
}

const same = (v: number) => v;

export const METRICS: Record<MetricType, MetricDefinition> = {
  BLOOD_PRESSURE: {
    canonicalUnit: 'mmHg',
    units: { mmHg: same },
    possible: [40, 300],
    second: { name: 'diastolic', possible: [20, 200] },
    decimals: 0,
  },
  BLOOD_GLUCOSE: {
    canonicalUnit: 'mmol/L',
    units: { 'mmol/L': same, 'mg/dL': (v) => v / 18.016 },
    possible: [0.5, 50],
    decimals: 1,
    contexts: GLUCOSE_CONTEXTS,
  },
  WEIGHT: { canonicalUnit: 'kg', units: { kg: same, lb: (v) => v * 0.45359237 }, possible: [0.3, 400], decimals: 2 },
  HEIGHT: { canonicalUnit: 'cm', units: { cm: same, in: (v) => v * 2.54 }, possible: [20, 260], decimals: 1 },
  TEMPERATURE: { canonicalUnit: 'C', units: { C: same, F: (v) => ((v - 32) * 5) / 9 }, possible: [25, 45], decimals: 1 },
  PULSE: { canonicalUnit: 'bpm', units: { bpm: same }, possible: [20, 250], decimals: 0 },
  SPO2: { canonicalUnit: '%', units: { '%': same }, possible: [50, 100], decimals: 0 },
};

export interface MetricInput {
  type: MetricType;
  value: number;
  value2?: number | undefined;
  unit?: string | undefined;
  context?: string | undefined;
}

export interface NormalisedMetric {
  value: number;
  value2: number | null;
  unit: string;
  context: string | null;
}

export class MetricValidationError extends Error {
  constructor(
    message: string,
    readonly field: string,
  ) {
    super(message);
  }
}

const round = (v: number, decimals: number) => {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
};

/** Convert to the canonical unit and reject impossible values. */
export function normaliseMetric(input: MetricInput): NormalisedMetric {
  const def = METRICS[input.type];
  const unit = input.unit ?? def.canonicalUnit;
  const convert = def.units[unit];
  if (!convert) {
    throw new MetricValidationError(`Unit for ${input.type} must be one of: ${Object.keys(def.units).join(', ')}`, 'unit');
  }

  const value = round(convert(input.value), def.decimals);
  if (value < def.possible[0] || value > def.possible[1]) {
    throw new MetricValidationError(`This ${input.type.toLowerCase().replace('_', ' ')} value is not possible. Please check it.`, 'value');
  }

  let value2: number | null = null;
  if (def.second) {
    if (input.value2 === undefined) throw new MetricValidationError(`${def.second.name} value is required`, 'value2');
    value2 = round(convert(input.value2), def.decimals);
    if (value2 < def.second.possible[0] || value2 > def.second.possible[1]) {
      throw new MetricValidationError(`This ${def.second.name} value is not possible. Please check it.`, 'value2');
    }
    if (value2 >= value) throw new MetricValidationError('Systolic must be higher than diastolic', 'value2');
  } else if (input.value2 !== undefined) {
    throw new MetricValidationError(`${input.type} takes a single value`, 'value2');
  }

  let context: string | null = null;
  if (input.context !== undefined) {
    if (!def.contexts?.includes(input.context)) {
      throw new MetricValidationError(
        def.contexts ? `Context must be one of: ${def.contexts.join(', ')}` : `${input.type} has no context`,
        'context',
      );
    }
    context = input.context;
  }

  return { value, value2, unit: def.canonicalUnit, context };
}
