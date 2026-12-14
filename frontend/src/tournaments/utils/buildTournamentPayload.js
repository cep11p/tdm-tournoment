export function buildTournamentPayload(form, { includeStatus = true } = {}) {
  return {
    name: form.name,
    location: form.location,
    start_date: form.start_date,
    ...(form.end_date ? { end_date: form.end_date } : {}),
    ...(includeStatus && form.status ? { status: form.status } : {}),
  }
}
