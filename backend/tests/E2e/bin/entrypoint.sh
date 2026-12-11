#!/bin/sh
# Marcador, contrato de tests/E2e/environment.php y PHP-FPM.
# El master queda como root: bajar el proceso entero deja a PHP-FPM sin
# poder abrir /proc/self/fd/2. Los workers usan el uid del entorno.
set -eu

cd /var/www/html

if [ "$(id -u)" -ne 0 ]; then
    echo "app-e2e tiene que arrancar como root para crear /run/tdm-e2e." >&2
    exit 1
fi

printf '%s\n' 'tdm-e2e' > /run/tdm-e2e
chmod 644 /run/tdm-e2e

uid="${E2E_RUNTIME_UID:?}"
gid="${E2E_RUNTIME_GID:?}"
group_name=$(getent group "$gid" | cut -d: -f1)
if [ -z "$group_name" ]; then
    groupadd -g "$gid" e2e
    group_name=e2e
fi
user_name=$(getent passwd "$uid" | cut -d: -f1)
if [ -z "$user_name" ]; then
    useradd -u "$uid" -g "$gid" -M -s /usr/sbin/nologin e2e
    user_name=e2e
fi
printf '[www]\nuser = %s\ngroup = %s\n' "$user_name" "$group_name" \
    > /usr/local/etc/php-fpm.d/zz-e2e-user.conf

if [ -f tests/E2e/.env.e2e ]; then
    set -a
    # shellcheck disable=SC1091
    . ./tests/E2e/.env.e2e
    set +a
fi

eval "$(php tests/E2e/bin/print-env.php)"

php tests/E2e/bin/serve.php
chown -R "$uid:$gid" tests/E2e/.runtime
exec php-fpm
