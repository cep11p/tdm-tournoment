<?php

namespace Tests\Concurrency\Support\Invariants;

/**
 * Incumplimiento de una invariante de la asignación de mesas.
 */
final class Violation
{
    /**
     * @param  string  $code  INV1 … INV9.
     * @param  array<string, mixed>  $context
     */
    public function __construct(
        public readonly string $code,
        public readonly string $message,
        public readonly array $context = [],
    ) {}

    public function describe(): string
    {
        return sprintf(
            '%s %s%s',
            $this->code,
            $this->message,
            $this->context === [] ? '' : ' '.json_encode($this->context, JSON_UNESCAPED_UNICODE),
        );
    }

    /**
     * @param  list<self>  $violations
     */
    public static function describeAll(array $violations): string
    {
        return $violations === []
            ? '  (ninguna)'
            : implode(PHP_EOL, array_map(static fn (self $violation): string => '  - '.$violation->describe(), $violations));
    }
}
