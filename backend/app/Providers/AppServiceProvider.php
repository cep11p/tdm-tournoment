<?php

namespace App\Providers;

use Illuminate\Support\ServiceProvider;
use Tests\E2e\Support\E2eDatabaseGuard;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        if (getenv('E2E_STACK') !== 'true') {
            return;
        }

        require_once dirname(__DIR__, 2).'/bootstrap/e2e.php';
        e2e_require_guards();
        E2eDatabaseGuard::ensureSafe($this->app);
    }
}
