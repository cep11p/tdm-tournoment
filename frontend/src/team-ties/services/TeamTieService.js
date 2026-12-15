import httpClient from '../../services/httpClient'
import { downloadAuthenticatedFile } from '../../shared/utils/downloadAuthenticatedFile'

const unwrap = (response) => response?.data?.data

const TeamTieService = {
  async listByGroup(groupId) {
    const response = await httpClient.get(`/groups/${groupId}/team-ties`)
    return unwrap(response) ?? []
  },

  async show(id) {
    const response = await httpClient.get(`/team-ties/${id}`)
    return unwrap(response) ?? null
  },

  async print(id) {
    const response = await httpClient.get(`/team-ties/${id}/print`)
    return unwrap(response) ?? null
  },

  async downloadPrintPdf(teamTieId) {
    await downloadAuthenticatedFile(`/team-ties/${teamTieId}/print/pdf`, {
      client: httpClient,
      params: { download: 1 },
      fallbackFilename: 'planilla-enfrentamiento.pdf',
    })
  },
}

export default TeamTieService
