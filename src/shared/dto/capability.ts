import { z } from 'zod'
import { CAPABILITY_IDS, CAPABILITY_KEYS } from '../capability.js'
import { CAPABILITY_STATUSES } from '../vocabulary.js'

export const capabilityKeySchema = z.enum(CAPABILITY_KEYS)
export const capabilityIdSchema = z.enum(CAPABILITY_IDS)
export const capabilityStatusSchema = z.enum(CAPABILITY_STATUSES)

export const capabilityAssessmentDtoSchema = z.strictObject({
  key: capabilityKeySchema,
  capId: capabilityIdSchema,
  status: capabilityStatusSchema,
  evidenceRefs: z.array(z.string().min(1).max(300)),
  limits: z.array(z.string().min(1).max(500)),
})

export const capabilityReportDtoSchema = z
  .strictObject({
    hostVersion: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/),
    platform: z.literal('win32-x64'),
    basis: z.enum(['p0-runtime-probe', 'p2-foundation']),
    capabilities: z.array(capabilityAssessmentDtoSchema).min(1),
  })
  .superRefine((report, context) => {
    const seen = new Set<string>()
    report.capabilities.forEach((entry, index) => {
      if (seen.has(entry.key)) {
        context.addIssue({
          code: 'custom',
          path: ['capabilities', index, 'key'],
          message: 'duplicate_capability_key',
        })
      }
      seen.add(entry.key)
      if (entry.status !== 'yes' && entry.limits.length === 0) {
        context.addIssue({
          code: 'custom',
          path: ['capabilities', index, 'limits'],
          message: 'limits_required_for_non_yes_status',
        })
      }
      if (
        (entry.status === 'yes' || entry.status === 'partial') &&
        entry.evidenceRefs.length === 0
      ) {
        context.addIssue({
          code: 'custom',
          path: ['capabilities', index, 'evidenceRefs'],
          message: 'evidence_refs_required',
        })
      }
    })
  })

export type CapabilityReportDto = Readonly<z.infer<typeof capabilityReportDtoSchema>>
