<?php

namespace Tests\Support;

trait AuthenticatesFunctionalApiRequests
{
    protected function setUpAuthenticatesFunctionalApiRequests(): void
    {
        $this->actingAsKeycloak(['organizer']);
    }
}
