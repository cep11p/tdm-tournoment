<?php

namespace Tests\Concurrency\Support\Exceptions;

use RuntimeException;

/**
 * Fallo de la infraestructura de concurrencia (no del código probado).
 */
final class HarnessException extends RuntimeException {}
