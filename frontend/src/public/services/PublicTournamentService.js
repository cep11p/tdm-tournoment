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
}

export default PublicTournamentService
