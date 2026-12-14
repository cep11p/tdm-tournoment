export function resolveDefaultOpenSection(code, registered) {
  switch (code) {
    case 'awaiting_registrations':
      return 'participants'
    case 'no_groups':
      return registered > 0 ? 'check-in' : 'participants'
    case 'group_stage_pending':
    case 'group_stage_in_progress':
    case 'group_stage_attention_required':
      return 'groups'
    case 'ready_for_bracket':
    case 'knockout_in_progress':
    case 'completed':
      return 'bracket'
    default:
      return null
  }
}

export function defaultCompetitionSections({
  code,
  registered = 0,
  hasGroupStage = true,
  pendingCheckInMembers = 0,
  tournamentFinished = false,
} = {}) {
  const section = resolveDefaultOpenSection(code, registered)
  const openDirectKnockoutCheckIn =
    hasGroupStage === false &&
    registered > 0 &&
    pendingCheckInMembers > 0 &&
    !tournamentFinished &&
    code !== 'completed'

  return {
    checkIn: section === 'check-in' || openDirectKnockoutCheckIn,
    groups: section === 'groups',
    bracket: section === 'bracket',
  }
}
