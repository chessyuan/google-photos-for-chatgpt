import { STANDBY_SESSION_STORAGE_KEY } from '../shared/constants'
import type {
  PickingSession,
  StandbyPickerSession,
} from '../shared/types'

let standbyStorageQueue: Promise<void> = Promise.resolve()
// Speculative launch links are for a recent page visit. Leave time for the
// Google document to load even when its API access deadline is still future.
const maximumStandbyAgeMs = 5 * 60_000
const minimumLaunchTimeMs = 30_000

export function standbyCanLaunch(session: StandbyPickerSession, now = Date.now()): boolean {
  const age = now - session.createdAt
  return age >= 0 && age < maximumStandbyAgeMs && Date.parse(session.expireTime) > now + minimumLaunchTimeMs
}

export type StandbyMissReason =
  | 'no session'
  | 'expired'
  | 'used'
  | 'max item count mismatch'

export interface StandbyConsumeResult {
  standby?: StandbyPickerSession
  missReason?: StandbyMissReason
  storageReadMilliseconds: number
}

export function withStandbySessionLock<T>(
  operation: () => Promise<T>,
): Promise<T> {
  const result = standbyStorageQueue.then(operation, operation)
  standbyStorageQueue = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

export function standbyFromPickingSession(
  session: PickingSession,
  maxItemCount: number,
  createdAt = Date.now(),
): StandbyPickerSession {
  return {
    sessionId: session.id,
    pickerUri: session.pickerUri,
    expireTime: session.expireTime,
    pollingConfig: session.pollingConfig,
    createdAt,
    used: false,
    maxItemCount,
    ready: false,
  }
}

export function getStandbyMissReason(
  session: StandbyPickerSession | undefined,
  maxItemCount: number,
  now = Date.now(),
): StandbyMissReason | undefined {
  if (!session) return 'no session'
  if (session.used) return 'used'
  if (session.maxItemCount !== maxItemCount) {
    return 'max item count mismatch'
  }
  if (!standbyCanLaunch(session, now)) return 'expired'
  return undefined
}

export function standbyIsUsable(
  session: StandbyPickerSession | undefined,
  maxItemCount: number,
  now = Date.now(),
): boolean {
  return getStandbyMissReason(session, maxItemCount, now) === undefined
}

export function clearStandbyPreloadState(
  session: StandbyPickerSession,
): StandbyPickerSession {
  const cleared = {
    ...session,
    ready: false,
  }
  delete cleared.pickerTabId
  delete cleared.pickerWindowId
  delete cleared.tabStatus
  delete cleared.preloadPresentation
  return cleared
}

export async function readStandbySession(): Promise<
  StandbyPickerSession | undefined
> {
  const stored = await chrome.storage.session.get(STANDBY_SESSION_STORAGE_KEY)
  return stored[STANDBY_SESSION_STORAGE_KEY] as
    | StandbyPickerSession
    | undefined
}

export async function writeStandbySession(
  session: StandbyPickerSession,
): Promise<void> {
  await chrome.storage.session.set({
    [STANDBY_SESSION_STORAGE_KEY]: structuredClone(session),
  })
}

export async function removeStandbySession(): Promise<void> {
  await chrome.storage.session.remove(STANDBY_SESSION_STORAGE_KEY)
}

export async function consumeStandbySession(
  maxItemCount: number,
  now?: number,
): Promise<StandbyConsumeResult> {
  return withStandbySessionLock(async () => {
    const readStartedAt = performance.now()
    const session = await readStandbySession()
    const storageReadMilliseconds = Math.max(
      0,
      performance.now() - readStartedAt,
    )
    const missReason = getStandbyMissReason(session, maxItemCount, now ?? Date.now())
    if (!session || missReason) {
      return { missReason, storageReadMilliseconds }
    }
    // Transfer exclusive ownership to the foreground. A wake/expiry handler
    // can now replace the standby without seeing or deleting the claimed ID.
    await removeStandbySession()
    return { standby: { ...session, used: true }, storageReadMilliseconds }
  })
}

export async function consumeStandbyAfterCreation(
  maxItemCount: number,
  inFlightCreation: Promise<unknown> | undefined,
  now?: number,
  isPostingSession: () => boolean = () => false,
): Promise<StandbyConsumeResult> {
  let result = await consumeStandbySession(maxItemCount, now)
  if (result.missReason === 'no session' && inFlightCreation) {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        // A failed speculative request must not fail the user's click.
        inFlightCreation.catch(() => undefined),
        new Promise<void>((resolve) => {
          // Give a matching POST already on the wire up to one second in
          // total. Slow authentication or cleanup gets only the initial 250 ms.
          timer = setTimeout(() => {
            if (isPostingSession()) timer = setTimeout(resolve, 750)
            else resolve()
          }, 250)
        }),
      ])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
    // Recheck expiry at consumption time, after the wait.
    result = await consumeStandbySession(maxItemCount, now)
  }
  return result
}
