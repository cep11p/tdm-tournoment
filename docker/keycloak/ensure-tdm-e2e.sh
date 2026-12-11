#!/bin/sh
# Deja listo el realm tdm-e2e en el Keycloak que ya está corriendo.
# No escribe en el realm tdm ni en master. Se puede ejecutar más de una vez.
set -eu

REALM=tdm-e2e
KC=/opt/keycloak/bin/kcadm.sh
REALM_FILE=/opt/keycloak/data/import/tdm-e2e-realm.json
SCOPE_FILE=/opt/keycloak/tdm-e2e-api-audience.json
SERVER=http://127.0.0.1:8080
SCOPE_NAME=tdm-api-audience

case $REALM in
    tdm|master)
        echo "El script no opera sobre el realm ${REALM}." >&2
        exit 1
        ;;
esac

if [ ! -x "$KC" ]; then
    echo "No está kcadm en ${KC}." >&2
    exit 1
fi

if ! grep -Eq '"realm"[[:space:]]*:[[:space:]]*"tdm-e2e"' "$REALM_FILE"; then
    echo "El archivo ${REALM_FILE} no define el realm tdm-e2e." >&2
    exit 1
fi

if grep -Eq '"realm"[[:space:]]*:[[:space:]]*"tdm"' "$REALM_FILE"; then
    echo "El archivo ${REALM_FILE} apunta al realm tdm." >&2
    exit 1
fi

if ! grep -Eq '"included\.client\.audience"[[:space:]]*:[[:space:]]*"tdm-api"' "$SCOPE_FILE"; then
    echo "El archivo ${SCOPE_FILE} no declara la audiencia tdm-api." >&2
    exit 1
fi

if [ -z "${KC_BOOTSTRAP_ADMIN_USERNAME:-}" ] || [ -z "${KC_BOOTSTRAP_ADMIN_PASSWORD:-}" ]; then
    echo "Faltan KC_BOOTSTRAP_ADMIN_USERNAME o KC_BOOTSTRAP_ADMIN_PASSWORD." >&2
    exit 1
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

CFG=$WORK/kcadm.config
ERR=$WORK/err
OUT=$WORK/out
NORM=$WORK/norm
TDM_REDIRECTS=$WORK/tdm-redirects
TDM_SCOPES=$WORK/tdm-scopes
: >"$ERR"
: >"$OUT"

KC_KIND=
KC_HTTP=

run_kc() {
    KC_KIND=
    KC_HTTP=
    if "$KC" "$@" --config "$CFG" >"$OUT" 2>"$ERR"; then
        return 0
    fi
    if grep -q 'Resource not found' "$ERR"; then
        KC_KIND=missing
        KC_HTTP=404
    elif grep -Eq 'invalid_grant|Invalid user credentials|HTTP 401|HTTP 403|Unauthorized' "$ERR"; then
        KC_KIND=auth
    elif grep -Eq 'Connection refused|Connect to |UnknownHost|SocketTimeout|Failed to send request|HTTP request error' "$ERR"; then
        KC_KIND=connect
    elif grep -Eq 'HTTP 409|Conflict detected|already exists' "$ERR"; then
        KC_KIND=conflict
        KC_HTTP=409
    else
        KC_KIND=other
        KC_HTTP=$(sed -n 's/.*HTTP \([0-9][0-9][0-9]\).*/\1/p' "$ERR" | head -n 1)
        case $KC_HTTP in
            404) KC_KIND=missing ;;
            401|403) KC_KIND=auth ;;
            409) KC_KIND=conflict ;;
        esac
    fi
    return 1
}

fail_kc() {
    case $KC_KIND in
        missing) echo "No existe el recurso al ${1}." >&2 ;;
        auth) echo "Autenticación o autorización rechazada al ${1}." >&2 ;;
        connect) echo "No hay conexión con Keycloak al ${1}." >&2 ;;
        conflict) echo "Keycloak informó un conflicto al ${1}." >&2 ;;
        *) echo "Keycloak rechazó la operación al ${1}." >&2 ;;
    esac
    exit 1
}

csv_id_for_name() {
    want=$1
    found=
    while IFS=, read -r id name extra; do
        if [ "$name" = "$want" ] && [ -z "$extra" ]; then
            if [ -n "$found" ]; then
                echo "Hay más de un recurso llamado ${want}." >&2
                exit 1
            fi
            found=$id
        fi
    done <"$OUT"
    printf '%s' "$found"
}

# La sesión de administración queda solo en $CFG, dentro de $WORK.
if ! run_kc config credentials --server "$SERVER" --realm master \
    --user "$KC_BOOTSTRAP_ADMIN_USERNAME" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD"; then
    case $KC_KIND in
        auth) echo "Autenticación rechazada en el realm master." >&2 ;;
        connect) echo "No hay conexión con Keycloak." >&2 ;;
        missing) echo "Keycloak no encontró el endpoint de administración." >&2 ;;
        *) echo "No se pudo abrir la sesión de administración." >&2 ;;
    esac
    exit 1
fi

if ! run_kc get realms/tdm --fields realm; then
    if [ "$KC_KIND" != missing ]; then
        fail_kc "leer el realm tdm"
    fi
    printf 'absent\n' >"$TDM_REDIRECTS"
    printf 'absent\n' >"$TDM_SCOPES"
    echo "realm tdm: ausente"
else
    if ! run_kc get clients -r tdm -q clientId=tdm-frontend --fields 'redirectUris,webOrigins'; then
        fail_kc "leer los redirects de tdm-frontend en el realm tdm"
    fi
    tr -d ' \n\t' <"$OUT" >"$TDM_REDIRECTS"
    if ! grep -Fq 'http://localhost:5173/*' "$TDM_REDIRECTS" \
        || ! grep -Fq 'http://127.0.0.1:5173/*' "$TDM_REDIRECTS"; then
        echo "El realm tdm no tiene los redirects de desarrollo en el puerto 5173. El script no continúa." >&2
        exit 1
    fi
    if grep -Fq '5174' "$TDM_REDIRECTS"; then
        echo "El realm tdm contiene el puerto 5174. El script no continúa." >&2
        exit 1
    fi
    if ! run_kc get client-scopes -r tdm --fields name --format csv --noquotes; then
        fail_kc "leer los client scopes del realm tdm"
    fi
    sort "$OUT" >"$TDM_SCOPES"
    echo "realm tdm: presente"
fi

if run_kc get "realms/${REALM}" --fields realm; then
    echo "realm ${REALM}: ya existe"
elif [ "$KC_KIND" != missing ]; then
    fail_kc "consultar el realm ${REALM}"
elif run_kc create realms -f "$REALM_FILE"; then
    echo "realm ${REALM}: creado"
elif [ "$KC_KIND" = conflict ]; then
    echo "realm ${REALM}: ya existe"
else
    fail_kc "crear el realm ${REALM}"
fi

client_row() {
    want=$1
    if ! run_kc get clients -r "$REALM" -q "clientId=${want}" \
        --fields id,clientId,directAccessGrantsEnabled --format csv --noquotes; then
        fail_kc "consultar el client ${want}"
    fi
    rows=0
    while IFS= read -r line; do
        [ -n "$line" ] || continue
        rows=$((rows + 1))
        row=$line
    done <"$OUT"
    if [ "$rows" -eq 0 ]; then
        echo "No existe el client ${want} en el realm ${REALM}." >&2
        exit 1
    fi
    if [ "$rows" -ne 1 ]; then
        echo "Hay más de un client ${want} en el realm ${REALM}." >&2
        exit 1
    fi
    cid=${row#*,}
    cid=${cid%%,*}
    grant=${row##*,}
    if [ "$cid" != "$want" ]; then
        echo "La respuesta del client ${want} no es reconocible." >&2
        exit 1
    fi
    if [ "$grant" != false ]; then
        echo "El client ${want} tiene el password grant habilitado. El script no lo cambia." >&2
        exit 1
    fi
    printf '%s' "${row%%,*}"
}

client_row tdm-frontend >"$WORK/frontend-id"
client_row tdm-api >"$WORK/api-id"
FRONTEND_ID=$(cat "$WORK/frontend-id")
API_ID=$(cat "$WORK/api-id")
if [ -z "$FRONTEND_ID" ] || [ -z "$API_ID" ]; then
    echo "No se pudo identificar tdm-frontend o tdm-api." >&2
    exit 1
fi

sort_commas() {
    printf '%s\n' "$1" | tr ',' '\n' | sed '/^$/d' | sort
}

sort_logout() {
    printf '%s\n' "$1" | sed 's/##/\
/g' | sed '/^$/d' | sort
}

if ! run_kc get "clients/${FRONTEND_ID}" -r "$REALM" \
    --fields 'redirectUris,webOrigins,attributes(*)'; then
    fail_kc "leer redirects de tdm-frontend"
fi
tr -d ' \n\t' <"$OUT" >"$NORM"
redirects=$(sed -n 's/.*"redirectUris":\[\([^]]*\)\].*/\1/p' "$NORM")
origins=$(sed -n 's/.*"webOrigins":\[\([^]]*\)\].*/\1/p' "$NORM")
logout=$(sed -n 's/.*"post\.logout\.redirect\.uris":"\([^"]*\)".*/\1/p' "$NORM")
if [ -z "$redirects" ] || [ -z "$origins" ] || [ -z "$logout" ]; then
    echo "No se pudieron leer redirectUris, webOrigins o post-logout de tdm-frontend. El script no los modifica." >&2
    exit 1
fi
if printf '%s' "$redirects$origins$logout" | grep -Fq '5173'; then
    echo "tdm-frontend en el realm ${REALM} contiene el puerto 5173. El script no modifica redirects." >&2
    exit 1
fi
expected_redirects=$(printf '%s\n' '"http://127.0.0.1:5174/*"' '"http://localhost:5174/*"' | sort)
expected_origins=$(printf '%s\n' '"http://127.0.0.1:5174"' '"http://localhost:5174"' | sort)
expected_logout=$(printf '%s\n' 'http://127.0.0.1:5174/*' 'http://localhost:5174/*' | sort)
actual_redirects=$(sort_commas "$redirects")
actual_origins=$(sort_commas "$origins")
actual_logout=$(sort_logout "$logout")
if [ "$actual_redirects" != "$expected_redirects" ]; then
    echo "Los redirects de tdm-frontend no son solo http://localhost:5174/* y http://127.0.0.1:5174/*. El script no los modifica." >&2
    printf 'Encontrado: %s\n' "$redirects" >&2
    exit 1
fi
if [ "$actual_origins" != "$expected_origins" ]; then
    echo "Los web origins de tdm-frontend no son solo http://localhost:5174 y http://127.0.0.1:5174. El script no los modifica." >&2
    printf 'Encontrado: %s\n' "$origins" >&2
    exit 1
fi
if [ "$actual_logout" != "$expected_logout" ]; then
    echo "El post-logout de tdm-frontend no es solo :5174. El script no lo modifica." >&2
    printf 'Encontrado: %s\n' "$logout" >&2
    exit 1
fi
echo "tdm-frontend: redirects, web origins y post-logout de :5174"

if ! run_kc get "clients/${FRONTEND_ID}/default-client-scopes" -r "$REALM" \
    --fields name --format csv --noquotes; then
    fail_kc "leer los scopes por defecto de tdm-frontend"
fi
cp "$OUT" "$WORK/frontend-scopes"
if ! grep -qx 'roles' "$WORK/frontend-scopes"; then
    echo "El client tdm-frontend no tiene el scope roles. El script no recrea los scopes de serie." >&2
    exit 1
fi

if ! run_kc get client-scopes -r "$REALM" --fields id,name --format csv --noquotes; then
    fail_kc "listar los client scopes de ${REALM}"
fi
csv_id_for_name "$SCOPE_NAME" >"$WORK/scope-id"
SCOPE_ID=$(cat "$WORK/scope-id")

assert_scope_compatible() {
    if ! run_kc get "client-scopes/${SCOPE_ID}" -r "$REALM" \
        --fields 'name,protocol,attributes(*),protocolMappers(name,protocol,protocolMapper,config(*))'; then
        fail_kc "leer el scope ${SCOPE_NAME}"
    fi
    tr -d ' \n\t' <"$OUT" >"$NORM"
    problems=
    if ! grep -Fq '"name":"tdm-api-audience"' "$NORM"; then
        problems="${problems}name: no es tdm-api-audience."$'\n'
    fi
    if ! grep -Fq '"protocol":"openid-connect"' "$NORM"; then
        problems="${problems}protocol: no es openid-connect."$'\n'
    fi
    if ! grep -Fq '"include.in.token.scope":"false"' "$NORM"; then
        problems="${problems}include.in.token.scope: se esperaba false."$'\n'
    fi
    if ! grep -Fq '"display.on.consent.screen":"false"' "$NORM"; then
        problems="${problems}display.on.consent.screen: se esperaba false."$'\n'
    fi
    mappers=$(grep -o '"protocolMapper"' "$NORM" | wc -l | tr -d ' ')
    if [ "$mappers" != 1 ]; then
        problems="${problems}protocol mappers: encontrados ${mappers}, se esperaba 1."$'\n'
    fi
    if ! grep -Fq '"protocolMapper":"oidc-audience-mapper"' "$NORM"; then
        problems="${problems}protocolMapper: se esperaba oidc-audience-mapper."$'\n'
    fi
    audiences=$(grep -o '"included.client.audience"' "$NORM" | wc -l | tr -d ' ')
    if [ "$audiences" != 1 ] || ! grep -Fq '"included.client.audience":"tdm-api"' "$NORM"; then
        actual=$(sed -n 's/.*"included\.client\.audience":"\([^"]*\)".*/\1/p' "$NORM")
        problems="${problems}included.client.audience: encontrado \"${actual:-<vacío>}\", se esperaba \"tdm-api\"."$'\n'
    fi
    if ! grep -Fq '"id.token.claim":"false"' "$NORM"; then
        problems="${problems}id.token.claim: se esperaba false."$'\n'
    fi
    if ! grep -Fq '"access.token.claim":"true"' "$NORM"; then
        problems="${problems}access.token.claim: se esperaba true."$'\n'
    fi
    if grep -Fq '"userinfo.token.claim":' "$NORM" \
        && ! grep -Fq '"userinfo.token.claim":"false"' "$NORM"; then
        problems="${problems}userinfo.token.claim: se esperaba false."$'\n'
    fi
    if [ -n "$problems" ]; then
        echo "El scope ${SCOPE_NAME} ya existe y no es compatible. No se modifica." >&2
        printf '%s' "$problems" >&2
        exit 1
    fi
}

if [ -z "$SCOPE_ID" ]; then
    if run_kc create client-scopes -r "$REALM" -f "$SCOPE_FILE"; then
        echo "scope ${SCOPE_NAME}: creado"
    elif [ "$KC_KIND" != conflict ]; then
        fail_kc "crear el scope ${SCOPE_NAME}"
    else
        echo "scope ${SCOPE_NAME}: ya existe"
    fi
    if ! run_kc get client-scopes -r "$REALM" --fields id,name --format csv --noquotes; then
        fail_kc "volver a listar los client scopes de ${REALM}"
    fi
    csv_id_for_name "$SCOPE_NAME" >"$WORK/scope-id"
SCOPE_ID=$(cat "$WORK/scope-id")
    if [ -z "$SCOPE_ID" ]; then
        echo "No aparece el scope ${SCOPE_NAME} después de crearlo." >&2
        exit 1
    fi
    assert_scope_compatible
else
    assert_scope_compatible
    echo "scope ${SCOPE_NAME}: ya existe y es compatible"
fi

if grep -qx "$SCOPE_NAME" "$WORK/frontend-scopes"; then
    echo "scope ${SCOPE_NAME}: ya es default de tdm-frontend"
elif run_kc update "clients/${FRONTEND_ID}/default-client-scopes/${SCOPE_ID}" -r "$REALM"; then
    echo "scope ${SCOPE_NAME}: asignado a tdm-frontend"
else
    fail_kc "asignar ${SCOPE_NAME} a tdm-frontend"
fi

if ! run_kc get "clients/${FRONTEND_ID}/default-client-scopes" -r "$REALM" \
    --fields name --format csv --noquotes; then
    fail_kc "volver a leer los scopes por defecto de tdm-frontend"
fi
if ! grep -qx 'roles' "$OUT" || ! grep -qx "$SCOPE_NAME" "$OUT"; then
    echo "tdm-frontend no quedó con los scopes roles y ${SCOPE_NAME}." >&2
    exit 1
fi

if ! run_kc get roles -r "$REALM" --fields name --format csv --noquotes; then
    fail_kc "leer los roles de ${REALM}"
fi
for role in admin organizer scorekeeper player; do
    if ! grep -qx "$role" "$OUT"; then
        echo "Falta el rol ${role} en el realm ${REALM}." >&2
        exit 1
    fi
done

if ! run_kc get users -r "$REALM" -q username=admin --fields id,username --format csv --noquotes; then
    fail_kc "consultar el usuario admin"
fi
ADMIN_ID=
while IFS=, read -r id username; do
    if [ "$username" = admin ]; then
        ADMIN_ID=$id
        break
    fi
done <"$OUT"
if [ -z "$ADMIN_ID" ]; then
    echo "No existe el usuario admin en el realm ${REALM}." >&2
    exit 1
fi

if ! run_kc get "clients/${FRONTEND_ID}/evaluate-scopes/generate-example-access-token" \
    -r "$REALM" -q "userId=${ADMIN_ID}"; then
    fail_kc "generar el access token de ejemplo"
fi
tr -d ' \n\t' <"$OUT" >"$NORM"
aud=$(sed -n 's/.*"aud":\(\[[^]]*\]\|"[^"]*"\).*/\1/p' "$NORM")
roles=$(sed -n 's/.*"realm_access":{"roles":\(\[[^]]*\]\).*/\1/p' "$NORM")
if ! printf '%s' "$aud" | grep -q '"tdm-api"'; then
    echo "El access token de ejemplo no incluye la audiencia tdm-api." >&2
    exit 1
fi
if ! printf '%s' "$roles" | grep -q '"admin"'; then
    echo "El access token de ejemplo no incluye el rol admin." >&2
    exit 1
fi

echo "verificación: audiencia tdm-api, rol admin, scopes roles y ${SCOPE_NAME}, password grant deshabilitado"

if grep -qx absent "$TDM_REDIRECTS"; then
    if run_kc get realms/tdm --fields realm; then
        echo "El realm tdm apareció durante la ejecución." >&2
        exit 1
    fi
    if [ "$KC_KIND" != missing ]; then
        fail_kc "volver a leer el realm tdm"
    fi
    echo "realm tdm: ausente, sin cambios"
else
    if ! run_kc get clients -r tdm -q clientId=tdm-frontend --fields 'redirectUris,webOrigins'; then
        fail_kc "volver a leer los redirects del realm tdm"
    fi
    tr -d ' \n\t' <"$OUT" >"$WORK/tdm-redirects-now"
    if ! run_kc get client-scopes -r tdm --fields name --format csv --noquotes; then
        fail_kc "volver a leer los client scopes del realm tdm"
    fi
    sort "$OUT" >"$WORK/tdm-scopes-now"
    before=$(sha256sum "$TDM_REDIRECTS" "$TDM_SCOPES" | cut -d' ' -f1 | tr -d '\n')
    after=$(sha256sum "$WORK/tdm-redirects-now" "$WORK/tdm-scopes-now" | cut -d' ' -f1 | tr -d '\n')
    if [ "$before" != "$after" ]; then
        echo "El realm tdm cambió durante la ejecución." >&2
        exit 1
    fi
    echo "realm tdm: sin cambios"
fi
