export function isTournamentPublished(tournament) {
  return Boolean(tournament?.published_at)
}

export function publicationSummary(tournament) {
  return isTournamentPublished(tournament) ? 'Publicado' : 'No publicado'
}

export async function runPublicationChange({ isBusy, setBusy, request, apply }) {
  if (isBusy()) {
    return { ok: false, ignored: true }
  }

  setBusy(true)

  try {
    apply(await request())

    return { ok: true }
  } catch (error) {
    return { ok: false, error }
  } finally {
    setBusy(false)
  }
}
