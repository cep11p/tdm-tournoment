<?php

namespace Tests\Concurrency\Actors;

use App\Actions\Competition\UpdateCompetitionAction;
use App\Http\Requests\Competition\UpdateCompetitionRequest;
use App\Models\Competition;
use Illuminate\Routing\Redirector;
use Illuminate\Routing\Route;

/**
 * Edita una competencia como el endpoint PATCH: valida con el Form Request
 * real (incluida la validación temprana de campos estructurales) y ejecuta
 * la Action real con los datos validados.
 *
 * Entre la validación y la Action ejecuta la sentencia de marca
 * VALIDATED_MARK: una barrera sobre ella detiene al actor en la ventana
 * entre el Form Request y la transacción.
 *
 * Argumentos: competition_id, payload.
 */
final class UpdateCompetitionTask implements ActorTask
{
    public const VALIDATED_MARK = "select 'update-competition:validated' as phase";

    public function __invoke(array $arguments, ActorContext $context): mixed
    {
        $competition = Competition::query()->findOrFail((int) $arguments['competition_id']);

        $request = UpdateCompetitionRequest::create(
            '/api/v1/competitions/'.$competition->id,
            'PATCH',
            (array) $arguments['payload'],
        );
        $request->setContainer($context->app)->setRedirector($context->app->make(Redirector::class));
        $request->setRouteResolver(static function () use ($request, $competition): Route {
            $route = (new Route(['PATCH'], 'api/v1/competitions/{competition}', []))->bind($request);
            $route->setParameter('competition', $competition);

            return $route;
        });
        $request->validateResolved();

        $context->main->select(self::VALIDATED_MARK);

        $updated = $context->app->make(UpdateCompetitionAction::class)($competition, $request->validated());

        return [
            'competition_id' => (int) $updated->id,
            'category_id' => $updated->category_id !== null ? (int) $updated->category_id : null,
            'points_per_set' => (int) $updated->points_per_set,
            'name' => $updated->name,
        ];
    }
}
