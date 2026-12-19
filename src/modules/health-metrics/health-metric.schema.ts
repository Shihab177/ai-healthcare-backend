import { z } from 'zod';
import { paginationQuery } from '../../common/validation/common.schema.js';
import { isValidTimeZone } from '../../common/utils/time.js';
import { METRIC_TYPES } from './metric.catalog.js';

const metricType = z.enum(METRIC_TYPES);

export const recordMetricSchema = z
  .object({
    type: metricType,
    value: z.number().finite(),
    value2: z.number().finite().optional(),
    unit: z.string().trim().max(20).optional(),
    context: z.string().trim().max(30).optional(),
    measuredAt: z.iso.datetime({ offset: true }),
    notes: z.string().trim().max(500).optional(),
    /** Client-generated UUID: retrying the same entry (e.g. after going offline) does not duplicate it. */
    clientRef: z.uuid().optional(),
  })
  .strict();

export const listMetricsQuery = paginationQuery.extend({
  type: metricType.optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});

export const seriesQuery = z.object({
  type: metricType,
  from: z.iso.date(),
  to: z.iso.date(),
  timezone: z.string().default('Asia/Dhaka').refine(isValidTimeZone, 'Unknown time zone'),
});

export const patientIdParam = z.object({ patientId: z.uuid() });
