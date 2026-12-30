import { z } from 'zod';
import { interventionAnswersSchema } from '../consumption-records/consumption-records.dto.js';

export const temptationIdDto = z.object({
  params: z.object({
    temptationId: z.coerce.bigint().positive(),
  }),
});

export const createWishlistDecisionDto = temptationIdDto.extend({
  body: z.object({
    decisionType: z.enum(['BUY', 'SKIP', 'DELAY']),
    selectedWaitType: z.enum(['1H', '1D', '3D', '1W']).optional(),
    riskScore: z.number().int().min(0).max(5).optional(),
    interventionAnswers: interventionAnswersSchema,
  }),
});
