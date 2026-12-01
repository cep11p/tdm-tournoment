<?php

namespace Tests\Concurrency\Support\Exceptions;

use RuntimeException;

/**
 * Un actor esperó una barrera más que su timeout: la transacción del actor se revierte.
 */
final class BarrierTimeoutException extends RuntimeException {}
