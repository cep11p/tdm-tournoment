<?php

namespace Tests\Concurrency\Actors;

/**
 * Tarea que ejecuta un actor (proceso PHP independiente). Recibe argumentos
 * JSON y devuelve datos serializables a JSON. Una excepción se informa como
 * resultado `error` del actor, con su código de MariaDB si lo hay.
 */
interface ActorTask
{
    /**
     * @param  array<string, mixed>  $arguments
     */
    public function __invoke(array $arguments, ActorContext $context): mixed;
}
