<?php

namespace Tests\Concurrency\Support\Exceptions;

use RuntimeException;

/**
 * Una condición sondeada no se cumplió antes del deadline.
 */
final class WaitTimeoutException extends RuntimeException {}
