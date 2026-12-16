<?php

namespace Tests\Concurrency\Scenarios;

use App\Actions\Tournament\PublishTournamentAction;
use PHPUnit\Framework\Attributes\Group as TestGroup;
use PHPUnit\Framework\Attributes\Test;
use Tests\Concurrency\ConcurrencyTestCase;

/**
 * Publicar y despublicar toman el lock del torneo y no escriben
 * competencias, grupos ni partidos. Dos operaciones sobre la misma fila
 * quedan en serie: la segunda ve el estado confirmado por la primera.
 */
#[TestGroup('scenario')]
final class TournamentPublicationConcurrencyTest extends ConcurrencyTestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        $this->truncateAllTables();
    }

    #[Test]
    public function two_publishes_keep_one_timestamp_and_one_audit(): void
    {
        $tournament = $this->fixtures()->tournament();
        $publicId = $tournament->public_id;

        $this->concurrency()->actor('a', 'publish-tournament', ['tournament_id' => $tournament->id]);
        $this->concurrency()->actor('b', 'publish-tournament', ['tournament_id' => $tournament->id]);
        $results = $this->concurrency()->waitAll();

        $this->assertTrue($results['a']->ok());
        $this->assertTrue($results['b']->ok());
        $fresh = $tournament->fresh();
        $this->assertSame($publicId, $fresh->public_id);
        $this->assertNotNull($fresh->published_at);
        $this->assertSame('draft', $fresh->status->value);
        $this->assertSame($fresh->published_at?->toIso8601String(), $results['a']->result['published_at']);
        $this->assertSame($results['a']->result['published_at'], $results['b']->result['published_at']);
        $this->assertSame(1, $this->auditCount('tournament.published'));
        $this->assertSame(0, $this->auditCount('tournament.unpublished'));
    }

    #[Test]
    public function two_unpublishes_of_an_unpublished_tournament_do_nothing(): void
    {
        $tournament = $this->fixtures()->tournament();

        $this->concurrency()->actor('a', 'unpublish-tournament', ['tournament_id' => $tournament->id]);
        $this->concurrency()->actor('b', 'unpublish-tournament', ['tournament_id' => $tournament->id]);
        $results = $this->concurrency()->waitAll();

        $this->assertTrue($results['a']->ok());
        $this->assertTrue($results['b']->ok());
        $this->assertNull($tournament->fresh()->published_at);
        $this->assertSame($tournament->public_id, $tournament->fresh()->public_id);
        $this->assertSame(0, $this->auditCount('tournament.unpublished'));
    }

    #[Test]
    public function publish_and_unpublish_leave_a_single_consistent_outcome(): void
    {
        $tournament = $this->fixtures()->tournament();
        $publicId = $tournament->public_id;

        $this->concurrency()->actor('publish', 'publish-tournament', ['tournament_id' => $tournament->id]);
        $this->concurrency()->actor('unpublish', 'unpublish-tournament', ['tournament_id' => $tournament->id]);
        $results = $this->concurrency()->waitAll();

        $this->assertTrue($results['publish']->ok());
        $this->assertTrue($results['unpublish']->ok());
        $fresh = $tournament->fresh();
        $this->assertSame($publicId, $fresh->public_id);
        $this->assertSame('draft', $fresh->status->value);

        $published = $this->auditCount('tournament.published');
        $unpublished = $this->auditCount('tournament.unpublished');

        if ($fresh->published_at === null) {
            $this->assertSame(1, $published);
            $this->assertSame(1, $unpublished);
        } else {
            $this->assertSame(1, $published);
            $this->assertSame(0, $unpublished);
        }
    }

    #[Test]
    public function publish_and_rename_keep_both_changes(): void
    {
        $tournament = $this->fixtures()->tournament();
        $publicId = $tournament->public_id;

        $this->concurrency()->actor('publish', 'publish-tournament', ['tournament_id' => $tournament->id]);
        $this->concurrency()->actor('rename', 'rename-tournament', [
            'tournament_id' => $tournament->id,
            'name' => 'Nombre concurrente',
        ]);
        $results = $this->concurrency()->waitAll();

        $this->assertTrue($results['publish']->ok());
        $this->assertTrue($results['rename']->ok());
        $fresh = $tournament->fresh();
        $this->assertSame('Nombre concurrente', $fresh->name);
        $this->assertSame($publicId, $fresh->public_id);
        $this->assertNotNull($fresh->published_at);
        $this->assertSame('draft', $fresh->status->value);
        $this->assertSame(1, $this->auditCount('tournament.published'));
        $this->assertSame(1, $this->auditCount('tournament.updated'));
    }

    #[Test]
    public function publish_and_a_rejected_close_do_not_change_status(): void
    {
        $tournament = $this->fixtures()->tournament();

        $this->concurrency()->actor('publish', 'publish-tournament', ['tournament_id' => $tournament->id]);
        $this->concurrency()->actor('close', 'close-tournament', ['tournament_id' => $tournament->id]);
        $results = $this->concurrency()->waitAll();

        $this->assertTrue($results['publish']->ok());
        $this->assertFalse($results['close']->ok());
        $fresh = $tournament->fresh();
        $this->assertSame('draft', $fresh->status->value);
        $this->assertNull($fresh->closed_at);
        $this->assertNotNull($fresh->published_at);
        $this->assertSame(1, $this->auditCount('tournament.published'));
        $this->assertSame(0, $this->auditCount('tournament.closed'));
    }

    #[Test]
    public function two_unpublishes_of_a_published_tournament_audit_once(): void
    {
        $tournament = $this->fixtures()->tournament();
        app(PublishTournamentAction::class)($tournament);
        $publicId = $tournament->fresh()->public_id;

        $this->concurrency()->actor('a', 'unpublish-tournament', ['tournament_id' => $tournament->id]);
        $this->concurrency()->actor('b', 'unpublish-tournament', ['tournament_id' => $tournament->id]);
        $results = $this->concurrency()->waitAll();

        $this->assertTrue($results['a']->ok());
        $this->assertTrue($results['b']->ok());
        $fresh = $tournament->fresh();
        $this->assertNull($fresh->published_at);
        $this->assertSame($publicId, $fresh->public_id);
        $this->assertSame(1, $this->auditCount('tournament.unpublished'));
    }

    private function auditCount(string $action): int
    {
        return (int) $this->app['db']->table('activity_log')->where('description', $action)->count();
    }
}
