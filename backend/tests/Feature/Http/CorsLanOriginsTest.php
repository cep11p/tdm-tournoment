<?php

namespace Tests\Feature\Http;

use Tests\Support\AuthenticatesFunctionalApiRequests;
use Tests\TestCase;

class CorsLanOriginsTest extends TestCase
{
    use AuthenticatesFunctionalApiRequests;

    public function test_testing_environment_does_not_enable_lan_origin_patterns(): void
    {
        $this->assertSame([], config('cors.allowed_origins_patterns'));
        $this->assertFalse(config('cors.supports_credentials'));
    }

    public function test_explicit_configured_origins_remain_allowed(): void
    {
        $origins = config('cors.allowed_origins');

        $this->assertIsArray($origins);
        $this->assertNotContains('*', $origins);

        $origin = $origins[0] ?? 'http://localhost:5173';

        $this->withHeaders([
            'Origin' => $origin,
            'Access-Control-Request-Method' => 'GET',
        ])->options('/api/v1/tournaments')
            ->assertHeader('Access-Control-Allow-Origin', $origin);
    }

    public function test_lan_origin_is_not_accepted_automatically_outside_development(): void
    {
        $response = $this->withHeaders([
            'Origin' => 'http://192.168.1.166:5173',
            'Access-Control-Request-Method' => 'GET',
        ])->options('/api/v1/tournaments');

        $this->assertNotSame(
            'http://192.168.1.166:5173',
            $response->headers->get('Access-Control-Allow-Origin'),
        );
    }
}
