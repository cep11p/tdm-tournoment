import publicHttpClient from '../../services/publicHttpClient'

const unwrap = (response) => response?.data?.data

const PublicTournamentService = {
  async show(publicId) {
    const response = await publicHttpClient.get(`/public/tournaments/${publicId}`)
    return unwrap(response) ?? null
  },

  async competitions(publicId) {
    const response = await publicHttpClient.get(`/public/tournaments/${publicId}/competitions`)
    const data = response?.data?.data

    return Array.isArray(data) ? data : []
  },

  async competition(publicId, competitionId) {
    const response = await publicHttpClient.get(
      `/public/tournaments/${publicId}/competitions/${competitionId}`,
    )

    return unwrap(response) ?? null
  },

  async groups(publicId, competitionId) {
    const response = await publicHttpClient.get(
      `/public/tournaments/${publicId}/competitions/${competitionId}/groups`,
    )

    return response?.data?.data
  },

  async bracket(publicId, competitionId) {
    const response = await publicHttpClient.get(
      `/public/tournaments/${publicId}/competitions/${competitionId}/bracket`,
    )

    return response?.data?.data
  },

  async results(publicId, competitionId) {
    const response = await publicHttpClient.get(
      `/public/tournaments/${publicId}/competitions/${competitionId}/results`,
    )

    return response?.data?.data
  },
}

export default PublicTournamentService
