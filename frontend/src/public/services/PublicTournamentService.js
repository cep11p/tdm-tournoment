import publicHttpClient from '../../services/publicHttpClient'

const unwrap = (response) => response?.data?.data

const PublicTournamentService = {
  async show(publicId) {
    const response = await publicHttpClient.get(`/public/tournaments/${publicId}`)
    return unwrap(response) ?? null
  },
}

export default PublicTournamentService
