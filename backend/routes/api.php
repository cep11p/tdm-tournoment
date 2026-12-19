<?php

use App\Http\Controllers\Api\V1\AuditLogController;
use App\Http\Controllers\Api\V1\AuthenticatedUserController;
use App\Http\Controllers\Api\V1\BracketNextRoundController;
use App\Http\Controllers\Api\V1\CategoryController;
use App\Http\Controllers\Api\V1\ClubController;
use App\Http\Controllers\Api\V1\CompetitionBracketController;
use App\Http\Controllers\Api\V1\CompetitionBracketPrintController;
use App\Http\Controllers\Api\V1\CompetitionCheckInController;
use App\Http\Controllers\Api\V1\CompetitionController;
use App\Http\Controllers\Api\V1\CompetitionFinalStandingsController;
use App\Http\Controllers\Api\V1\CompetitionGroupsPrintController;
use App\Http\Controllers\Api\V1\CompetitionGroupsPrintPdfController;
use App\Http\Controllers\Api\V1\CompetitionStandingsController;
use App\Http\Controllers\Api\V1\GameController;
use App\Http\Controllers\Api\V1\GroupCheckInExceptionController;
use App\Http\Controllers\Api\V1\GroupController;
use App\Http\Controllers\Api\V1\GroupManualTiebreakController;
use App\Http\Controllers\Api\V1\GroupPlayerController;
use App\Http\Controllers\Api\V1\GroupPlayerStatusController;
use App\Http\Controllers\Api\V1\GroupPlayingTableController;
use App\Http\Controllers\Api\V1\GroupPrintController;
use App\Http\Controllers\Api\V1\GroupPrintPdfController;
use App\Http\Controllers\Api\V1\GroupRandomGenerateController;
use App\Http\Controllers\Api\V1\GroupRandomRegenerateController;
use App\Http\Controllers\Api\V1\GroupRoundRobinGameController;
use App\Http\Controllers\Api\V1\GroupStandingsController;
use App\Http\Controllers\Api\V1\GroupTeamTieController;
use App\Http\Controllers\Api\V1\PlayerController;
use App\Http\Controllers\Api\V1\PlayingTableController;
use App\Http\Controllers\Api\V1\PublicTournamentController;
use App\Http\Controllers\Api\V1\RankingController;
use App\Http\Controllers\Api\V1\RankingRuleController;
use App\Http\Controllers\Api\V1\RatingRuleVersionController;
use App\Http\Controllers\Api\V1\RatingSystemController;
use App\Http\Controllers\Api\V1\RegistrationController;
use App\Http\Controllers\Api\V1\TableAllocationController;
use App\Http\Controllers\Api\V1\TeamTieController;
use App\Http\Controllers\Api\V1\TeamTieFormatController;
use App\Http\Controllers\Api\V1\TeamTieGameLineupController;
use App\Http\Controllers\Api\V1\TeamTiePrintController;
use App\Http\Controllers\Api\V1\TeamTiePrintPdfController;
use App\Http\Controllers\Api\V1\TournamentController;
use Illuminate\Support\Facades\Route;

Route::prefix(config('api.version_prefix', 'v1'))
    ->group(function (): void {
        // 120/min por IP: una apertura de la consulta, varias personas detrás de la misma salida.
        Route::middleware('throttle:120,1')->group(function (): void {
            Route::get('public/tournaments/{publicId}', [PublicTournamentController::class, 'show'])
                ->name('public.tournaments.show');
            Route::get('public/tournaments/{publicId}/competitions', [PublicTournamentController::class, 'competitions'])
                ->name('public.tournaments.competitions');
            Route::get('public/tournaments/{publicId}/competitions/{competitionId}', [PublicTournamentController::class, 'competition'])
                ->name('public.tournaments.competitions.show');
            Route::get('public/tournaments/{publicId}/competitions/{competitionId}/groups', [PublicTournamentController::class, 'groups'])
                ->name('public.tournaments.competitions.groups');
            Route::get('public/tournaments/{publicId}/competitions/{competitionId}/bracket', [PublicTournamentController::class, 'bracket'])
                ->name('public.tournaments.competitions.bracket');
            Route::get('public/tournaments/{publicId}/competitions/{competitionId}/results', [PublicTournamentController::class, 'results'])
                ->name('public.tournaments.competitions.results');
        });

        Route::middleware('auth.keycloak')
            ->group(function (): void {
                Route::get('me', AuthenticatedUserController::class)
                    ->name('me');

                Route::middleware('permission:tournaments.view')->group(function (): void {
                    Route::get('tournaments', [TournamentController::class, 'index'])->name('tournaments.index');
                    Route::get('tournaments/{tournament}', [TournamentController::class, 'show'])->name('tournaments.show');
                    Route::get('tournaments/{tournament}/playing-tables', [PlayingTableController::class, 'index'])
                        ->name('tournaments.playing-tables.index');
                });

                Route::middleware('permission:tournaments.manage')
                    ->post('tournaments', [TournamentController::class, 'store'])
                    ->name('tournaments.store');
                Route::middleware('permission:tournaments.manage')
                    ->match(['put', 'patch'], 'tournaments/{tournament}', [TournamentController::class, 'update'])
                    ->name('tournaments.update');
                Route::middleware('permission:tournaments.manage')
                    ->post('tournaments/{tournament}/close', [TournamentController::class, 'close'])
                    ->name('tournaments.close');
                Route::middleware('permission:tournaments.manage')
                    ->post('tournaments/{tournament}/publish', [TournamentController::class, 'publish'])
                    ->name('tournaments.publish');
                Route::middleware('permission:tournaments.manage')
                    ->post('tournaments/{tournament}/unpublish', [TournamentController::class, 'unpublish'])
                    ->name('tournaments.unpublish');

                Route::middleware('permission:tournaments.manage')
                    ->scopeBindings()
                    ->group(function (): void {
                        Route::post('tournaments/{tournament}/playing-tables', [PlayingTableController::class, 'store'])
                            ->name('tournaments.playing-tables.store');
                        Route::match(['put', 'patch'], 'tournaments/{tournament}/playing-tables/{playingTable}', [PlayingTableController::class, 'update'])
                            ->name('tournaments.playing-tables.update');
                        Route::delete('tournaments/{tournament}/playing-tables/{playingTable}', [PlayingTableController::class, 'destroy'])
                            ->name('tournaments.playing-tables.destroy');
                        Route::middleware('table.allocation')->group(function (): void {
                            Route::post('tournaments/{tournament}/playing-tables/{playingTable}/failure', [TableAllocationController::class, 'failure'])
                                ->name('tournaments.playing-tables.failure');
                            Route::post('tournaments/{tournament}/table-allocation/pause', [TableAllocationController::class, 'pause'])
                                ->name('tournaments.table-allocation.pause');
                            Route::post('tournaments/{tournament}/table-allocation/resume', [TableAllocationController::class, 'resume'])
                                ->name('tournaments.table-allocation.resume');
                            Route::post('tournaments/{tournament}/table-allocation/recalculate', [TableAllocationController::class, 'recalculate'])
                                ->name('tournaments.table-allocation.recalculate');
                        });
                    });
                Route::middleware(['permission:groups.manage', 'table.allocation'])
                    ->get('tournaments/{tournament}/table-allocation', [TableAllocationController::class, 'show'])
                    ->name('tournaments.table-allocation.show');

                Route::middleware('permission:competitions.view')->group(function (): void {
                    Route::get('tournaments/{tournament}/competitions', [CompetitionController::class, 'index'])
                        ->name('tournaments.competitions.index');
                    Route::get('competitions/{competition}', [CompetitionController::class, 'show'])
                        ->name('competitions.show');
                });
                Route::middleware('permission:competitions.manage')
                    ->post('tournaments/{tournament}/competitions', [CompetitionController::class, 'store'])
                    ->name('tournaments.competitions.store');
                Route::middleware('permission:competitions.manage')
                    ->match(['put', 'patch'], 'competitions/{competition}', [CompetitionController::class, 'update'])
                    ->name('competitions.update');

                Route::middleware('permission:standings.view')->group(function (): void {
                    Route::get('competitions/{competition}/standings', [CompetitionStandingsController::class, 'index'])
                        ->name('competitions.standings.index');
                    Route::get('competitions/{competition}/final-standings', [CompetitionFinalStandingsController::class, 'index'])
                        ->name('competitions.final-standings.index');
                    Route::get('groups/{group}/standings', [GroupStandingsController::class, 'index'])
                        ->name('groups.standings.index');
                });

                Route::middleware('permission:brackets.view')->group(function (): void {
                    Route::get('competitions/{competition}/bracket', [CompetitionBracketController::class, 'show'])
                        ->name('competitions.bracket.show');
                    Route::get('competitions/{competition}/bracket/print', CompetitionBracketPrintController::class)
                        ->name('competitions.bracket.print');
                });
                Route::middleware('permission:brackets.manage')
                    ->post('competitions/{competition}/bracket', [CompetitionBracketController::class, 'store'])
                    ->name('competitions.bracket.store');
                Route::middleware('permission:brackets.advance_round')
                    ->post('brackets/{bracket}/next-round', [BracketNextRoundController::class, 'store'])
                    ->name('brackets.next-round.store');

                Route::middleware('permission:players.view')->group(function (): void {
                    Route::get('players', [PlayerController::class, 'index'])->name('players.index');
                    Route::get('players/{player}', [PlayerController::class, 'show'])->name('players.show');
                });
                Route::middleware('permission:players.manage')
                    ->post('players', [PlayerController::class, 'store'])
                    ->name('players.store');
                Route::middleware('permission:players.manage')
                    ->match(['put', 'patch'], 'players/{player}', [PlayerController::class, 'update'])
                    ->name('players.update');
                Route::middleware('permission:players.manage')
                    ->delete('players/{player}', [PlayerController::class, 'destroy'])
                    ->name('players.destroy');

                Route::middleware('permission:catalog.view')->group(function (): void {
                    Route::get('categories', [CategoryController::class, 'index'])
                        ->name('categories.index');
                    Route::get('team-tie-formats', [TeamTieFormatController::class, 'index'])
                        ->name('team-tie-formats.index');
                    Route::get('team-tie-formats/{team_tie_format}', [TeamTieFormatController::class, 'show'])
                        ->name('team-tie-formats.show');
                    Route::get('clubs', [ClubController::class, 'index'])
                        ->name('clubs.index');
                });

                Route::get('rankings', [RankingController::class, 'index'])->name('rankings.index');
                Route::get('rankings/{ranking}', [RankingController::class, 'show'])->name('rankings.show');
                Route::get('rankings/{ranking}/standings', [RankingController::class, 'standings'])
                    ->name('rankings.standings.index');
                Route::get('rankings/{ranking}/players/{player}/transactions', [RankingController::class, 'playerTransactions'])
                    ->name('rankings.players.transactions');
                Route::middleware('permission:rankings.manage')
                    ->scopeBindings()
                    ->group(function (): void {
                        Route::post('rankings', [RankingController::class, 'store'])
                            ->name('rankings.store');
                        Route::match(['put', 'patch'], 'rankings/{ranking}', [RankingController::class, 'update'])
                            ->name('rankings.update');
                        Route::delete('rankings/{ranking}', [RankingController::class, 'destroy'])
                            ->name('rankings.destroy');
                        Route::post('rankings/{ranking}/rules', [RankingRuleController::class, 'store'])
                            ->name('rankings.rules.store');
                        Route::match(['put', 'patch'], 'rankings/{ranking}/rules/{rule}', [RankingRuleController::class, 'update'])
                            ->name('rankings.rules.update');
                        Route::delete('rankings/{ranking}/rules/{rule}', [RankingRuleController::class, 'destroy'])
                            ->name('rankings.rules.destroy');
                    });

                Route::middleware('permission:ratings.manage')
                    ->scopeBindings()
                    ->group(function (): void {
                        Route::get('rating-systems', [RatingSystemController::class, 'index'])
                            ->name('rating-systems.index');
                        Route::post('rating-systems', [RatingSystemController::class, 'store'])
                            ->name('rating-systems.store');
                        Route::get('rating-systems/{ratingSystem}', [RatingSystemController::class, 'show'])
                            ->name('rating-systems.show');
                        Route::match(['put', 'patch'], 'rating-systems/{ratingSystem}', [RatingSystemController::class, 'update'])
                            ->name('rating-systems.update');
                        Route::get('rating-systems/{ratingSystem}/versions', [RatingRuleVersionController::class, 'index'])
                            ->name('rating-systems.versions.index');
                        Route::post('rating-systems/{ratingSystem}/versions', [RatingRuleVersionController::class, 'store'])
                            ->name('rating-systems.versions.store');
                        Route::get('rating-systems/{ratingSystem}/versions/{ratingRuleVersion}', [RatingRuleVersionController::class, 'show'])
                            ->name('rating-systems.versions.show');
                        Route::match(['put', 'patch'], 'rating-systems/{ratingSystem}/versions/{ratingRuleVersion}', [RatingRuleVersionController::class, 'update'])
                            ->name('rating-systems.versions.update');
                        Route::post('rating-systems/{ratingSystem}/versions/{ratingRuleVersion}/publish', [RatingRuleVersionController::class, 'publish'])
                            ->name('rating-systems.versions.publish');
                    });

                Route::middleware('permission:registrations.view')->group(function (): void {
                    Route::get('competitions/{competition}/registrations', [RegistrationController::class, 'index'])
                        ->name('competitions.registrations.index');
                    Route::get('competitions/{competition}/check-in', [CompetitionCheckInController::class, 'show'])
                        ->name('competitions.check-in.show');
                });
                Route::middleware('permission:registrations.manage')
                    ->post('competitions/{competition}/registrations', [RegistrationController::class, 'store'])
                    ->name('competitions.registrations.store');
                Route::middleware('permission:registrations.manage')
                    ->delete('competitions/{competition}/registrations/{entry}', [RegistrationController::class, 'destroy'])
                    ->whereNumber('entry')
                    ->name('competitions.registrations.destroy');
                Route::middleware('permission:registrations.manage')
                    ->post('competitions/{competition}/registrations/bulk', [RegistrationController::class, 'bulkStore'])
                    ->name('competitions.registrations.bulk');
                Route::middleware('permission:registrations.manage')
                    ->scopeBindings()
                    ->group(function (): void {
                        Route::post('competitions/{competition}/check-in/members/{member}', [CompetitionCheckInController::class, 'store'])
                            ->name('competitions.check-in.members.store');
                        Route::delete('competitions/{competition}/check-in/members/{member}', [CompetitionCheckInController::class, 'destroy'])
                            ->name('competitions.check-in.members.destroy');
                        Route::post('competitions/{competition}/check-in/bulk', [CompetitionCheckInController::class, 'bulk'])
                            ->name('competitions.check-in.bulk');
                    });

                Route::middleware('permission:groups.view')->group(function (): void {
                    Route::get('competitions/{competition}/groups', [GroupController::class, 'index'])
                        ->name('competitions.groups.index');
                    Route::get('competitions/{competition}/groups/print', CompetitionGroupsPrintController::class)
                        ->name('competitions.groups.print');
                    Route::get('competitions/{competition}/groups/print/pdf', CompetitionGroupsPrintPdfController::class)
                        ->name('competitions.groups.print.pdf');
                    Route::get('groups/{group}/players', [GroupPlayerController::class, 'index'])
                        ->name('groups.players.index');
                    Route::get('groups/{group}/print', [GroupPrintController::class, 'show'])
                        ->name('groups.print.show');
                    Route::get('groups/{group}/print/pdf', GroupPrintPdfController::class)
                        ->name('groups.print.pdf');
                    Route::get('groups/{group}/team-ties', [GroupTeamTieController::class, 'index'])
                        ->name('groups.team-ties.index');
                });
                Route::middleware('permission:groups.manage')
                    ->post('competitions/{competition}/groups', [GroupController::class, 'store'])
                    ->name('competitions.groups.store');
                Route::middleware('permission:groups.manage')
                    ->post('competitions/{competition}/groups/random-generate', GroupRandomGenerateController::class)
                    ->name('competitions.groups.random-generate');
                Route::middleware('permission:groups.regenerate')
                    ->post('competitions/{competition}/groups/regenerate-random', GroupRandomRegenerateController::class)
                    ->name('competitions.groups.regenerate-random');
                Route::middleware('permission:groups.manage')
                    ->post('groups/{group}/players', [GroupPlayerController::class, 'store'])
                    ->name('groups.players.store');
                Route::middleware('permission:groups.manage')
                    ->delete('groups/{group}/players/{competitionEntry}', [GroupPlayerController::class, 'destroy'])
                    ->name('groups.players.destroy');
                Route::middleware('permission:groups.manage')
                    ->post('groups/{group}/move-player', [GroupPlayerController::class, 'move'])
                    ->name('groups.players.move');
                Route::middleware('permission:groups.manage')
                    ->post('groups/{group}/round-robin-games', [GroupRoundRobinGameController::class, 'store'])
                    ->name('groups.round-robin-games.store');
                Route::middleware('permission:groups.manage')
                    ->post('groups/{group}/manual-tiebreaks', [GroupManualTiebreakController::class, 'store'])
                    ->name('groups.manual-tiebreaks.store');
                Route::middleware('permission:groups.manage')
                    ->post('groups/{group}/player-status', [GroupPlayerStatusController::class, 'store'])
                    ->name('groups.player-status.store');
                Route::middleware(['permission:groups.manage', 'table.allocation'])
                    ->group(function (): void {
                        Route::get('groups/{group}/table-status', [GroupPlayingTableController::class, 'status'])
                            ->name('groups.table-status.show');
                        Route::put('groups/{group}/playing-table', [GroupPlayingTableController::class, 'update'])
                            ->name('groups.playing-table.update');
                        Route::post('groups/{group}/check-in-exception', [GroupCheckInExceptionController::class, 'store'])
                            ->name('groups.check-in-exception.store');
                        Route::delete('groups/{group}/check-in-exception', [GroupCheckInExceptionController::class, 'destroy'])
                            ->name('groups.check-in-exception.destroy');
                    });

                Route::middleware('permission:matches.view')->group(function (): void {
                    Route::get('competitions/{competition}/games', [GameController::class, 'index'])
                        ->name('competitions.games.index');
                    Route::get('games/{game}', [GameController::class, 'show'])->name('games.show');
                    Route::get('team-ties/{team_tie}', [TeamTieController::class, 'show'])->name('team-ties.show');
                    Route::get('team-ties/{team_tie}/print', TeamTiePrintController::class)
                        ->name('team-ties.print');
                    Route::get('team-ties/{team_tie}/print/pdf', TeamTiePrintPdfController::class)
                        ->name('team-ties.print.pdf');
                });
                Route::middleware('permission:matches.create')
                    ->post('competitions/{competition}/games', [GameController::class, 'store'])
                    ->name('competitions.games.store');
                Route::middleware('permission:groups.manage')
                    ->post('team-tie-games/{team_tie_game}/lineup', [TeamTieGameLineupController::class, 'store'])
                    ->name('team-tie-games.lineup.store');
                Route::middleware('permission:matches.delete')
                    ->delete('games/{game}', [GameController::class, 'destroy'])
                    ->name('games.destroy');
                Route::post('games/{game}/sets', [GameController::class, 'storeSet'])
                    ->middleware('permission:matches.record_result')
                    ->name('games.sets.store');
                Route::middleware('permission:matches.correct_result')
                    ->post('games/{game}/corrections', [GameController::class, 'correctResult'])
                    ->name('games.corrections.store');

                Route::middleware('permission:audit.view')
                    ->get('audit-logs', [AuditLogController::class, 'index'])
                    ->name('audit-logs.index');
                Route::middleware('permission:audit.view')
                    ->get('audit-logs/{activity}', [AuditLogController::class, 'show'])
                    ->name('audit-logs.show');
            });
    });
