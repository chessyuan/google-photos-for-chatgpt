export async function authorizeAndCreatePickerSession<TAuthorization, TSession>(
  authorize: () => Promise<TAuthorization>,
  createSession: (authorization: TAuthorization) => Promise<TSession>,
  recover?: (error: unknown) => Promise<TAuthorization>,
): Promise<TSession> {
  const authorization = await authorize()
  try {
    return await createSession(authorization)
  } catch (error) {
    if (!recover) throw error
    return createSession(await recover(error))
  }
}
