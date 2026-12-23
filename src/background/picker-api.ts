import { PICKER_API_ROOT } from '../shared/constants'
import { ApiError, UserFacingError } from '../shared/errors'
import { message } from '../shared/i18n'
import { withRequestDeadline } from './request-deadline'
import type {
  MediaItemsResponse,
  PickedMediaItem,
  PickingSession,
} from '../shared/types'

export type AuthorizedFetch = (
  input: string,
  init?: RequestInit,
  interactive?: boolean,
) => Promise<Response>

interface GoogleErrorBody {
  error?: {
    code?: number
    message?: string
    status?: string
    details?: Array<{ reason?: string }>
  }
}

const DEFAULT_REQUEST_TIMEOUT_MILLISECONDS = 12_000

async function readError(response: Response): Promise<ApiError> {
  let body: GoogleErrorBody | undefined
  try {
    body = (await response.clone().json()) as GoogleErrorBody
  } catch {
    body = undefined
  }

  const apiStatus = body?.error?.status
  const detail =
    body?.error?.message || response.statusText || 'HTTP ' + response.status
  return new ApiError(
    response.status,
    'Google Photos Picker API ' + response.status + ': ' + detail,
    apiStatus,
    Array.isArray(body?.error?.details)
      ? body.error.details.find((detail) => detail?.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')?.reason
      : undefined,
  )
}

export class PickerApi {
  constructor(
    private readonly request: AuthorizedFetch,
    private readonly requestTimeoutMilliseconds =
      DEFAULT_REQUEST_TIMEOUT_MILLISECONDS,
  ) {}

  private async requestWithTimeout<T>(
    url: string,
    init: RequestInit,
    interactive: boolean,
    consume: (response: Response) => Promise<T>,
  ): Promise<T> {
    return withRequestDeadline(
      async (signal) => {
        const response = await this.request(
          url,
          { ...init, signal },
          interactive,
        )
        return consume(response)
      },
      this.requestTimeoutMilliseconds,
      new UserFacingError(message('googlePhotosRequestTimedOut')),
      init.signal,
    )
  }

  private async json<T>(
    url: string,
    init?: RequestInit,
    interactive = false,
  ): Promise<T> {
    return this.requestWithTimeout(url, init ?? {}, interactive, async (response) => {
      if (!response.ok) throw await readError(response)
      return (await response.json()) as T
    })
  }

  async createSession(
    maxItemCount: number,
    interactive = true,
  ): Promise<PickingSession> {
    return this.json<PickingSession>(
      PICKER_API_ROOT + '/sessions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pickingConfig: { maxItemCount: String(maxItemCount) },
        }),
      },
      interactive,
    )
  }

  async getSession(sessionId: string): Promise<PickingSession> {
    if (!sessionId) throw new UserFacingError('Picker session ID is missing.')
    return this.json<PickingSession>(
      PICKER_API_ROOT + '/sessions/' + encodeURIComponent(sessionId),
    )
  }

  async deleteSession(sessionId: string): Promise<void> {
    if (!sessionId) return
    await this.requestWithTimeout(
      PICKER_API_ROOT + '/sessions/' + encodeURIComponent(sessionId),
      { method: 'DELETE' },
      false,
      async (response) => {
        if (!response.ok && response.status !== 404) {
          throw await readError(response)
        }
      },
    )
  }

  async listAllMediaItems(sessionId: string): Promise<PickedMediaItem[]> {
    const items: PickedMediaItem[] = []
    const seenTokens = new Set<string>()
    let pageToken: string | undefined

    do {
      const params = new URLSearchParams({
        sessionId,
        pageSize: '100',
      })
      if (pageToken) params.set('pageToken', pageToken)

      const result = await this.json<MediaItemsResponse>(
        PICKER_API_ROOT + '/mediaItems?' + params,
      )
      items.push(...(result.mediaItems ?? []))

      pageToken = result.nextPageToken
      if (pageToken) {
        if (seenTokens.has(pageToken)) {
          throw new UserFacingError(
            'Google Photos Picker returned a repeated pagination token.',
          )
        }
        seenTokens.add(pageToken)
      }
    } while (pageToken)

    return items
  }
}

// A missing or expired Picker session needs a new launch URL. OAuth refusals
// must still reach the click's normal authorization recovery.
export function sessionAccessEnded(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 410 ||
    (error.status === 403 && error.apiStatus === 'PERMISSION_DENIED' && !error.reason))
}

export async function getLaunchableSession(api: PickerApi, id: string): Promise<PickingSession | undefined> {
  try {
    const session = await api.getSession(id)
    return session.mediaItemsSet ? undefined : session
  } catch (error) {
    if (sessionAccessEnded(error)) return
    throw error
  }
}

export function parseGoogleDuration(value: string | undefined): number {
  if (!value) return 0
  const match = /^(\d+(?:\.\d+)?)s$/.exec(value.trim())
  if (!match) {
    throw new UserFacingError('Invalid Google polling duration: ' + value)
  }
  return Number(match[1]) * 1000
}

export function appendAutoclose(pickerUri: string): string {
  const url = new URL(pickerUri)
  if (url.origin !== 'https://photos.google.com' || url.username || url.password) throw new UserFacingError(message('pickerOpeningFailed'))
  const pathname = url.pathname.replace(/\/+$/, '')
  url.pathname = pathname.endsWith('/autoclose')
    ? pathname
    : pathname + '/autoclose'
  return url.toString()
}
