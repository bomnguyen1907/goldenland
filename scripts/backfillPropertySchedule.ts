import dotenv from 'dotenv'

dotenv.config()

import { getPayload, type Payload } from 'payload'
import type { Property } from '../src/payload-types'
import { SCHEDULE_CONTEXT_KEY } from '../src/hooks/refreshScheduledProperties'

const APPLY = process.argv.includes('--apply')
const START_ID = 102
const END_ID = 278
const PAGE_SIZE = 500
const MAX_SAMPLE_LOG = 30

const DEFAULT_DURATION_DAYS_BY_POST_TYPE = {
  normal: 15,
  silver: 7,
  gold: 7,
  diamond: 7,
} as const satisfies Record<NonNullable<Property['postType']>, number>

type BackfillCandidate = Pick<
  Property,
  'id' | 'title' | 'status' | 'postType' | 'createdAt' | 'scheduledPublishAt' | 'expiresAt'
>

const skipScheduleRefreshContext = {
  [SCHEDULE_CONTEXT_KEY]: true,
} as const

const isValidDate = (value: string | null | undefined): value is string => {
  return typeof value === 'string' && !Number.isNaN(new Date(value).getTime())
}

const getDurationDays = (postType: Property['postType']): number | null => {
  if (!postType || !(postType in DEFAULT_DURATION_DAYS_BY_POST_TYPE)) return null

  return DEFAULT_DURATION_DAYS_BY_POST_TYPE[
    postType as keyof typeof DEFAULT_DURATION_DAYS_BY_POST_TYPE
  ]
}

const fetchCandidates = async (
  payload: Awaited<ReturnType<typeof getPayload>>,
): Promise<BackfillCandidate[]> => {
  const candidates: BackfillCandidate[] = []

  for (let page = 1; ; page += 1) {
    const result = await payload.find({
      collection: 'properties',
      where: {
        and: [
          { id: { greater_than_equal: START_ID } },
          { id: { less_than_equal: END_ID } },
        ],
      },
      page,
      limit: PAGE_SIZE,
      depth: 0,
      overrideAccess: true,
      context: skipScheduleRefreshContext,
      select: {
        id: true,
        title: true,
        status: true,
        postType: true,
        createdAt: true,
        scheduledPublishAt: true,
        expiresAt: true,
      },
    })

    candidates.push(...(result.docs as BackfillCandidate[]))
    if (page >= result.totalPages) break
  }

  return candidates
}

async function backfill(payload: Payload) {
  const candidates = await fetchCandidates(payload)
  // These legacy records have no schedule at all. Treating `createdAt` as the
  // start date would make every record expire immediately, so this backfill
  // re-publishes them from the time the script is executed.
  const scheduledPublishAt = new Date()

  let updated = 0
  let skippedWithExistingExpiry = 0
  const skippedInvalid: Array<Record<string, unknown>> = []
  const samples: Array<Record<string, unknown>> = []

  for (const property of candidates) {
    if (isValidDate(property.expiresAt)) {
      skippedWithExistingExpiry += 1
      continue
    }

    const durationDays = getDurationDays(property.postType)

    if (!durationDays) {
      skippedInvalid.push({
        id: property.id,
        postType: property.postType,
        createdAt: property.createdAt,
        scheduledPublishAt: property.scheduledPublishAt,
        reason: 'unsupported postType',
      })
      continue
    }

    const expiresAt = new Date(scheduledPublishAt)
    expiresAt.setUTCDate(expiresAt.getUTCDate() + durationDays)

    const nextData = {
      scheduledPublishAt: scheduledPublishAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    }

    if (APPLY) {
      await payload.update({
        collection: 'properties',
        id: property.id,
        data: nextData,
        overrideAccess: true,
        context: skipScheduleRefreshContext,
      })
    }

    updated += 1

    if (samples.length < MAX_SAMPLE_LOG) {
      samples.push({
        id: property.id,
        title: property.title,
        postType: property.postType,
        status: property.status,
        durationDays,
        scheduledPublishAt: nextData.scheduledPublishAt,
        expiresAt: nextData.expiresAt,
        expiredAtRunTime: expiresAt <= scheduledPublishAt,
      })
    }
  }

  console.log(
    JSON.stringify(
      {
        mode: APPLY ? 'apply' : 'dry-run',
        idRange: [START_ID, END_ID],
        scheduledPublishAt: scheduledPublishAt.toISOString(),
        durationDaysByPostType: DEFAULT_DURATION_DAYS_BY_POST_TYPE,
        found: candidates.length,
        backfilled: updated,
        skippedWithExistingExpiry,
        skippedInvalid,
        samples,
      },
      null,
      2,
    ),
  )
}

async function run() {
  const { default: config } = await import('../src/payload.config')
  const payload = await getPayload({ config: await config })

  try {
    await backfill(payload)
  } finally {
    await payload.destroy()
  }
}

run().catch((error) => {
  console.error('PROPERTY_SCHEDULE_BACKFILL_FAILED:', error)
  process.exitCode = 1
})
