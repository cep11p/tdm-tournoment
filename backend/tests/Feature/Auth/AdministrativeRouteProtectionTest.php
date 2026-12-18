<?php

namespace Tests\Feature\Auth;

use App\Http\Middleware\AuthenticateKeycloak;
use App\Models\Competition;
use App\Models\Group;
use App\Support\Print\PrintPdfFilename;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Support\Facades\Route;
use Tests\Support\TournamentTestContext;
use Tests\TestCase;

class AdministrativeRouteProtectionTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        $this->bootstrapKeycloak();
    }

    protected function tearDown(): void
    {
        $this->resetKeycloakClock();

        parent::tearDown();
    }

    public function test_administrative_routes_require_keycloak_authentication_once(): void
    {
        $this->app->make(Kernel::class);
        $router = $this->app->make('router');
        $checked = 0;

        $this->assertFalse($this->isReservedPublicRoute('api/v1/publicity'));
        $this->assertFalse($this->isReservedPublicRoute('api/v1/public-draft'));
        $this->assertTrue($this->isReservedPublicRoute('api/v1/public'));
        $this->assertTrue($this->isReservedPublicRoute('api/v1/public/tournaments'));
        $this->assertTrue($this->isAdministrativeApiRoute('api/v1/publicity'));

        foreach (Route::getRoutes() as $route) {
            $uri = $route->uri();

            if (! $this->isAdministrativeApiRoute($uri) || $this->isReservedPublicRoute($uri)) {
                continue;
            }

            $middleware = $router->gatherRouteMiddleware($route);
            $authCount = count(array_filter(
                $middleware,
                fn (string $name): bool => $name === AuthenticateKeycloak::class || $name === 'auth.keycloak',
            ));

            $this->assertSame(
                1,
                $authCount,
                $route->methods()[0].' /'.$uri.' debe autenticar una sola vez.',
            );
            $checked++;
        }

        $this->assertGreaterThan(30, $checked);
    }

    public function test_read_routes_keep_the_approved_permission_map(): void
    {
        $expected = [
            'tournaments.index' => 'permission:tournaments.view',
            'tournaments.show' => 'permission:tournaments.view',
            'tournaments.playing-tables.index' => 'permission:tournaments.view',
            'tournaments.competitions.index' => 'permission:competitions.view',
            'competitions.show' => 'permission:competitions.view',
            'competitions.standings.index' => 'permission:standings.view',
            'competitions.final-standings.index' => 'permission:standings.view',
            'groups.standings.index' => 'permission:standings.view',
            'competitions.bracket.show' => 'permission:brackets.view',
            'competitions.bracket.print' => 'permission:brackets.view',
            'players.index' => 'permission:players.view',
            'players.show' => 'permission:players.view',
            'categories.index' => 'permission:catalog.view',
            'clubs.index' => 'permission:catalog.view',
            'team-tie-formats.index' => 'permission:catalog.view',
            'team-tie-formats.show' => 'permission:catalog.view',
            'competitions.registrations.index' => 'permission:registrations.view',
            'competitions.check-in.show' => 'permission:registrations.view',
            'competitions.groups.index' => 'permission:groups.view',
            'competitions.groups.print' => 'permission:groups.view',
            'competitions.groups.print.pdf' => 'permission:groups.view',
            'groups.players.index' => 'permission:groups.view',
            'groups.print.show' => 'permission:groups.view',
            'groups.print.pdf' => 'permission:groups.view',
            'groups.team-ties.index' => 'permission:groups.view',
            'competitions.games.index' => 'permission:matches.view',
            'games.show' => 'permission:matches.view',
            'team-ties.show' => 'permission:matches.view',
            'team-ties.print' => 'permission:matches.view',
            'team-ties.print.pdf' => 'permission:matches.view',
            'rankings.index' => null,
            'rankings.show' => null,
            'rankings.standings.index' => null,
            'rankings.players.transactions' => null,
            'me' => null,
            'audit-logs.index' => 'permission:audit.view',
            'audit-logs.show' => 'permission:audit.view',
            'rating-systems.index' => 'permission:ratings.manage',
            'tournaments.publish' => 'permission:tournaments.manage',
            'tournaments.unpublish' => 'permission:tournaments.manage',
            'tournaments.table-allocation.show' => 'permission:groups.manage',
            'groups.table-status.show' => 'permission:groups.manage',
        ];

        foreach ($expected as $name => $permission) {
            $route = Route::getRoutes()->getByName($name);
            $this->assertNotNull($route, $name);
            $middleware = $route->gatherMiddleware();

            if ($permission === null) {
                $this->assertFalse(
                    collect($middleware)->contains(fn (string $item): bool => str_starts_with($item, 'permission:')),
                    $name.' no debe exigir un permiso de lectura adicional.',
                );

                continue;
            }

            $this->assertContains($permission, $middleware, $name);
        }
    }

    public function test_anonymous_administrative_reads_are_rejected(): void
    {
        foreach ($this->administrativeReadUrls() as $url) {
            $this->getJson($url)
                ->assertUnauthorized()
                ->assertJson([
                    'message' => 'No autenticado.',
                    'code' => 'unauthenticated',
                ]);
        }
    }

    public function test_authenticated_user_without_read_permission_receives_forbidden(): void
    {
        $headers = $this->keycloakAuthHeaders(['offline_access']);

        $this->getJson('/api/v1/tournaments', $headers)
            ->assertForbidden()
            ->assertJson([
                'message' => 'No autorizado.',
                'code' => 'forbidden',
            ]);

        $this->getJson('/api/v1/players', $headers)->assertForbidden();
        $this->getJson('/api/v1/categories', $headers)->assertForbidden();
        $this->getJson('/api/v1/rankings', $headers)->assertOk();
    }

    public function test_player_can_read_without_write_permission(): void
    {
        $headers = $this->keycloakAuthHeaders(['player']);
        $urls = $this->administrativeReadUrls();

        foreach ($urls as $url) {
            $response = $this->getJson($url, $headers);
            $this->assertContains(
                $response->status(),
                [200, 404, 422],
                $url.' respondió '.$response->status(),
            );
            $this->assertNotSame(401, $response->status());
            $this->assertNotSame(403, $response->status());
        }

        $this->getJson('/api/v1/tournaments', $headers)->assertOk();
        $this->getJson('/api/v1/players', $headers)->assertOk();
        $this->getJson('/api/v1/categories', $headers)->assertOk();
        $this->getJson('/api/v1/clubs', $headers)->assertOk();
        $this->getJson('/api/v1/rankings', $headers)->assertOk();
        $this->getJson('/api/v1/team-tie-formats', $headers)->assertOk();
    }

    public function test_scorekeeper_and_organizer_can_read_rankings(): void
    {
        foreach (['scorekeeper', 'organizer', 'admin'] as $role) {
            $this->getJson('/api/v1/rankings', $this->keycloakAuthHeaders([$role]))
                ->assertOk();
        }
    }

    public function test_pdf_endpoints_reject_anonymous_requests_and_keep_download_contract(): void
    {
        $context = $this->tournamentContext();
        $setup = $this->createPrintableGroup($context);
        $group = $setup['group'];
        $competition = $setup['competition'];

        $groupPdf = $context->apiUrl("groups/{$group->id}/print/pdf");
        $groupsPdf = $context->apiUrl("competitions/{$competition->id}/groups/print/pdf");

        $this->get($groupPdf)->assertUnauthorized();
        $this->get($groupsPdf)->assertUnauthorized();

        $headers = $this->keycloakAuthHeaders(['player']);
        $groupResponse = $this->get($groupPdf, $headers);
        $groupResponse->assertOk();
        $this->assertStringContainsString('application/pdf', (string) $groupResponse->headers->get('Content-Type'));
        $this->assertStringStartsWith('%PDF', $groupResponse->getContent());
        $this->assertStringContainsString('inline', (string) $groupResponse->headers->get('Content-Disposition'));
        $this->assertStringContainsString(
            PrintPdfFilename::group($group->name, $group->id),
            (string) $groupResponse->headers->get('Content-Disposition'),
        );

        $download = $this->get($groupPdf.'?download=1', $headers);
        $download->assertOk();
        $this->assertStringContainsString('attachment', (string) $download->headers->get('Content-Disposition'));
        $this->assertStringContainsString(
            PrintPdfFilename::group($group->name, $group->id),
            (string) $download->headers->get('Content-Disposition'),
        );
        $this->assertStringStartsWith('%PDF', $download->getContent());

        $groupsResponse = $this->get($groupsPdf.'?download=1', $headers);
        $groupsResponse->assertOk();
        $this->assertStringStartsWith('%PDF', $groupsResponse->getContent());
        $this->assertStringContainsString('attachment', (string) $groupsResponse->headers->get('Content-Disposition'));
        $this->assertStringContainsString(
            PrintPdfFilename::competitionGroups($competition->name, $competition->id),
            (string) $groupsResponse->headers->get('Content-Disposition'),
        );
    }

    public function test_health_check_remains_anonymous(): void
    {
        $this->get('/up')->assertOk();
    }

    public function test_cors_preflight_does_not_require_authentication(): void
    {
        $origin = config('cors.allowed_origins')[0] ?? 'http://localhost:5173';

        $this->withHeaders([
            'Origin' => $origin,
            'Access-Control-Request-Method' => 'GET',
            'Access-Control-Request-Headers' => 'Authorization',
        ])->options('/api/v1/tournaments')
            ->assertHeader('Access-Control-Allow-Origin', $origin)
            ->assertSuccessful();
    }

    public function test_missing_resource_does_not_bypass_authentication_for_an_existing_identifier(): void
    {
        $context = $this->tournamentContext();
        $tournament = $context->createTournament();

        $this->getJson($context->apiUrl("tournaments/{$tournament->id}"))
            ->assertUnauthorized();

        $missing = $this->getJson($context->apiUrl('tournaments/999999'));
        $this->assertContains($missing->status(), [401, 404]);
        $this->assertNotSame(200, $missing->status());
    }

    public function test_public_tournament_route_is_anonymous_read_only_and_throttled(): void
    {
        $this->app->make(Kernel::class);

        foreach ([
            'public.tournaments.show',
            'public.tournaments.competitions',
            'public.tournaments.competitions.show',
            'public.tournaments.competitions.groups',
            'public.tournaments.competitions.bracket',
            'public.tournaments.competitions.results',
        ] as $name) {
            $route = Route::getRoutes()->getByName($name);

            $this->assertNotNull($route);
            $this->assertSame(['GET', 'HEAD'], $route->methods());
            $this->assertTrue($this->isReservedPublicRoute($route->uri()));

            $middleware = implode("\n", $this->app->make('router')->gatherRouteMiddleware($route));

            $this->assertStringNotContainsString('auth.keycloak', $middleware);
            $this->assertStringNotContainsString(AuthenticateKeycloak::class, $middleware);
            $this->assertTrue(
                str_contains($middleware, 'throttle:120,1') || str_contains($middleware, 'ThrottleRequests:120,1'),
            );
        }
    }

    private function isAdministrativeApiRoute(string $uri): bool
    {
        return $uri === 'api/v1' || str_starts_with($uri, 'api/v1/');
    }

    private function isReservedPublicRoute(string $uri): bool
    {
        return $uri === 'api/v1/public' || str_starts_with($uri, 'api/v1/public/');
    }

    /**
     * @return list<string>
     */
    private function administrativeReadUrls(): array
    {
        $context = $this->tournamentContext();
        $setup = $this->createPrintableGroup($context);
        $competition = $setup['competition'];
        $group = $setup['group'];
        $player = $context->createPlayers(1)[0];

        return [
            '/api/v1/tournaments',
            $context->apiUrl("tournaments/{$competition->tournament_id}"),
            $context->apiUrl("tournaments/{$competition->tournament_id}/playing-tables"),
            $context->apiUrl("tournaments/{$competition->tournament_id}/competitions"),
            $context->apiUrl("competitions/{$competition->id}"),
            $context->apiUrl("competitions/{$competition->id}/standings"),
            $context->apiUrl("competitions/{$competition->id}/final-standings"),
            $context->apiUrl("competitions/{$competition->id}/bracket"),
            $context->apiUrl("competitions/{$competition->id}/bracket/print"),
            '/api/v1/players',
            $context->apiUrl("players/{$player->id}"),
            '/api/v1/categories',
            '/api/v1/clubs',
            '/api/v1/team-tie-formats',
            '/api/v1/rankings',
            $context->apiUrl("competitions/{$competition->id}/registrations"),
            $context->apiUrl("competitions/{$competition->id}/check-in"),
            $context->apiUrl("competitions/{$competition->id}/groups"),
            $context->apiUrl("competitions/{$competition->id}/groups/print"),
            $context->apiUrl("groups/{$group->id}/players"),
            $context->apiUrl("groups/{$group->id}/print"),
            $context->apiUrl("groups/{$group->id}/standings"),
            $context->apiUrl("groups/{$group->id}/team-ties"),
            $context->apiUrl("competitions/{$competition->id}/games"),
        ];
    }

    /**
     * @return array{competition: Competition, group: Group}
     */
    private function createPrintableGroup(TournamentTestContext $context): array
    {
        $competition = $context->createCompetition();
        $players = $context->createPlayers(3);
        $context->registerPlayers($competition, $players);
        $group = $context->createGroupWithPlayers($competition, $players);
        $context->generateRoundRobin($group)->assertCreated();

        return [
            'competition' => $competition->fresh(),
            'group' => $group->fresh(),
        ];
    }
}
