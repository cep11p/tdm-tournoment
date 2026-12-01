<?php

namespace Tests\Concurrency\Support\Scenario;

use Illuminate\Database\Connection;

/**
 * Eventos de auditoría de asignación de mesas de un torneo, desde un id
 * dado (solo lectura). Cada evento: id, acción, sujeto y el resumen.
 */
final class AuditTrail
{
    private const ACTIONS = [
        'group.playing_table_assigned',
        'group.playing_table_released',
        'group.playing_table_moved',
        'tournament.table_allocation_paused',
        'tournament.table_allocation_resumed',
        'tournament.playing_table_failure_reported',
    ];

    /**
     * @param  list<array{id: int, action: string, subject_id: int, summary: array<string, mixed>}>  $events
     */
    private function __construct(
        public readonly array $events,
    ) {}

    public static function lastId(Connection $connection): int
    {
        return (int) $connection->table('activity_log')->max('id');
    }

    public static function since(Connection $connection, int $tournamentId, int $afterId): self
    {
        $events = $connection->table('activity_log')
            ->where('id', '>', $afterId)
            ->whereIn('description', self::ACTIONS)
            ->where('properties->context->tournament_id', $tournamentId)
            ->orderBy('id')
            ->get(['id', 'description', 'subject_id', 'properties'])
            ->map(static fn (object $row): array => [
                'id' => (int) $row->id,
                'action' => (string) $row->description,
                'subject_id' => (int) $row->subject_id,
                'summary' => (array) (json_decode((string) $row->properties, true)['summary'] ?? []),
            ])
            ->all();

        return new self($events);
    }

    /**
     * @return list<array{id: int, action: string, subject_id: int, summary: array<string, mixed>}>
     */
    public function of(string $action): array
    {
        return array_values(array_filter($this->events, static fn (array $event): bool => $event['action'] === $action));
    }

    /**
     * Acciones en orden, abreviadas (`assigned:grupo→mesa`, `released:grupo`, `paused`, …).
     *
     * @return list<string>
     */
    public function sequence(): array
    {
        return array_map(static function (array $event): string {
            $summary = $event['summary'];

            return match ($event['action']) {
                'group.playing_table_assigned' => sprintf('assigned:%d→%d', $event['subject_id'], $summary['playing_table_id'] ?? 0),
                'group.playing_table_released' => sprintf('released:%d', $event['subject_id']),
                'group.playing_table_moved' => sprintf('moved:%d→%d', $event['subject_id'], $summary['to_playing_table_id'] ?? 0),
                'tournament.table_allocation_paused' => 'paused',
                'tournament.table_allocation_resumed' => sprintf('resumed(%d)', $summary['assignments_count'] ?? -1),
                default => $event['action'],
            };
        }, $this->events);
    }

    public function describe(): string
    {
        if ($this->events === []) {
            return '  (sin eventos)';
        }

        return implode(PHP_EOL, array_map(
            static fn (array $event): string => sprintf(
                '  #%d %s sujeto=%d %s',
                $event['id'],
                $event['action'],
                $event['subject_id'],
                json_encode(array_intersect_key($event['summary'], array_flip([
                    'playing_table_id', 'queue_position', 'trigger', 'reason', 'assignments_count', 'queued_at',
                ])), JSON_UNESCAPED_UNICODE),
            ),
            $this->events,
        ));
    }
}
