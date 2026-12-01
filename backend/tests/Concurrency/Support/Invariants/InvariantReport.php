<?php

namespace Tests\Concurrency\Support\Invariants;

/**
 * Resultado de TableAllocationInvariants::verify().
 */
final class InvariantReport
{
    /**
     * @param  list<Violation>  $readOnlyViolations  INV1–INV4, INV6, INV7 (antes de cualquier reconciliación adicional).
     * @param  list<Violation>  $actorViolations  INV8, INV9.
     */
    public function __construct(
        public readonly array $readOnlyViolations,
        public readonly array $actorViolations,
        public readonly ?FixpointReport $fixpoint,
    ) {}

    /**
     * @return list<Violation>
     */
    public function violations(): array
    {
        if ($this->fixpoint !== null) {
            return [...$this->fixpoint->violations(), ...$this->actorViolations];
        }

        return [...$this->readOnlyViolations, ...$this->actorViolations];
    }

    public function isClean(): bool
    {
        return $this->violations() === [];
    }

    /**
     * @return list<string>
     */
    public function codes(): array
    {
        return array_values(array_unique(array_map(static fn (Violation $violation): string => $violation->code, $this->violations())));
    }

    public function describe(): string
    {
        $lines = [
            'Invariantes de asignación de mesas: '.($this->isClean() ? 'OK' : 'INCUMPLIDAS'),
            'Solo lectura (INV1–INV4, INV6, INV7):',
            Violation::describeAll($this->readOnlyViolations),
            'Actores (INV8, INV9):',
            Violation::describeAll($this->actorViolations),
        ];

        if ($this->fixpoint !== null) {
            $lines[] = $this->fixpoint->describe();
        }

        return implode(PHP_EOL, $lines);
    }
}
