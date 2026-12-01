<?php

namespace Tests\Concurrency\Support\Invariants;

/**
 * Resultado de INV5 (punto fijo). Conserva lo observado ANTES de la
 * reconciliación adicional para que esta no oculte una falla previa:
 *
 *  - violationsBefore: invariantes de solo lectura incumplidas antes.
 *  - pendingBefore: trabajo que el reconciliador debería haber hecho y no
 *    hizo (predicción de solo lectura).
 *  - changes / auditEvents: lo que efectivamente modificó la reconciliación.
 *  - violationsAfter: invariantes de solo lectura después.
 *
 * Es punto fijo solo si todas las listas están vacías.
 */
final class FixpointReport
{
    /**
     * @param  list<Violation>  $violationsBefore
     * @param  list<Violation>  $pendingBefore
     * @param  array{assigned: list<int>, released: list<int>}|null  $outcome
     * @param  list<string>  $changes
     * @param  list<string>  $auditEvents
     * @param  list<Violation>  $violationsAfter
     */
    public function __construct(
        public readonly array $violationsBefore,
        public readonly array $pendingBefore,
        public readonly ?array $outcome,
        public readonly array $changes,
        public readonly array $auditEvents,
        public readonly array $violationsAfter,
        public readonly ?string $reconcileError = null,
    ) {}

    public function isFixpoint(): bool
    {
        return $this->violationsBefore === []
            && $this->pendingBefore === []
            && $this->changes === []
            && $this->auditEvents === []
            && $this->violationsAfter === []
            && $this->reconcileError === null;
    }

    /**
     * Incumplimientos como violaciones INV5 (más las de solo lectura previas).
     *
     * @return list<Violation>
     */
    public function violations(): array
    {
        $violations = [...$this->violationsBefore, ...$this->pendingBefore];

        foreach ($this->changes as $change) {
            $violations[] = new Violation('INV5', 'La reconciliación adicional modificó el estado: '.$change);
        }

        foreach ($this->auditEvents as $event) {
            $violations[] = new Violation('INV5', 'La reconciliación adicional auditó: '.$event);
        }

        foreach ($this->violationsAfter as $violation) {
            $violations[] = new Violation($violation->code, 'Después de reconciliar: '.$violation->message, $violation->context);
        }

        if ($this->reconcileError !== null) {
            $violations[] = new Violation('INV5', 'La reconciliación adicional falló: '.$this->reconcileError);
        }

        return $violations;
    }

    public function describe(): string
    {
        return implode(PHP_EOL, [
            'INV5 punto fijo: '.($this->isFixpoint() ? 'sí' : 'NO'),
            'Antes de reconciliar — invariantes incumplidas:',
            Violation::describeAll($this->violationsBefore),
            'Antes de reconciliar — trabajo pendiente detectado:',
            Violation::describeAll($this->pendingBefore),
            'Reconciliación adicional — resultado: '.json_encode($this->outcome).($this->reconcileError !== null ? ' error: '.$this->reconcileError : ''),
            'Reconciliación adicional — cambios:',
            $this->changes === [] ? '  (ninguno)' : '  - '.implode(PHP_EOL.'  - ', $this->changes),
            'Reconciliación adicional — auditoría:',
            $this->auditEvents === [] ? '  (ninguna)' : '  - '.implode(PHP_EOL.'  - ', $this->auditEvents),
            'Después de reconciliar — invariantes incumplidas:',
            Violation::describeAll($this->violationsAfter),
        ]);
    }
}
