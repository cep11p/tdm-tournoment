import publicHttpClient from '../../services/publicHttpClient'

const unwrap = (response) => response?.data?.data

const PublicTournamentService = {
  async show(publicId) {
    return unwrap(await publicHttpClient.get(`/public/tournaments/${publicId}`))
  },

  async competitions(publicId) {
    return unwrap(await publicHttpClient.get(`/public/tournaments/${publicId}/competitions`))
  },

  async competition(publicId, competitionId) {
    return unwrap(await publicHttpClient.get(
      `/public/tournaments/${publicId}/competitions/${competitionId}`,
    ))
  },

  async groups(publicId, competitionId) {
    return unwrap(await publicHttpClient.get(
      `/public/tournaments/${publicId}/competitions/${competitionId}/groups`,
    ))
  },

  async bracket(publicId, competitionId) {
    return unwrap(await publicHttpClient.get(
      `/public/tournaments/${publicId}/competitions/${competitionId}/bracket`,
    ))
  },

  async results(publicId, competitionId) {
    return unwrap(await publicHttpClient.get(
      `/public/tournaments/${publicId}/competitions/${competitionId}/results`,
    ))
  },
}

export default PublicTournamentService
