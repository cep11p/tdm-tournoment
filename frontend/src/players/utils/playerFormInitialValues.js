export function playerFormInitialValues(player) {
  return {
    first_name: player?.first_name ?? '',
    last_name: player?.last_name ?? '',
    nickname: player?.nickname ?? '',
    category_id: player?.category_id ?? player?.category?.id ?? '',
    club_id: player?.club_id ?? player?.club?.id ?? '',
    active: player?.active ?? true,
  }
}
