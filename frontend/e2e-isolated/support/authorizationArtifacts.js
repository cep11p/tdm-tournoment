/**
 * Política de artefactos para los escenarios de autorización.
 * No cambia la configuración global de trazas ni de capturas de S1-S5.
 *
 * Las capturas de un fallo de login muestran el usuario.
 * El contexto de error puede guardar el valor del campo de contraseña,
 * por eso los escenarios de autorización deben usar authorizationFixture.
 */
export const authorizationArtifacts = {
  trace: 'off',
  screenshot: 'off',
}
