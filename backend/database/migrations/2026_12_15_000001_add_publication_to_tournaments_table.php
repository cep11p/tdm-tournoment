<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('tournaments', function (Blueprint $table): void {
            $table->uuid('public_id')->nullable()->unique()->after('id');
            $table->timestamp('published_at')->nullable()->after('closed_at');
        });

        DB::table('tournaments')
            ->whereNull('public_id')
            ->orderBy('id')
            ->lazyById()
            ->each(function (object $row): void {
                DB::table('tournaments')->where('id', $row->id)->update([
                    'public_id' => (string) Str::uuid(),
                ]);
            });

        Schema::table('tournaments', function (Blueprint $table): void {
            $table->uuid('public_id')->nullable(false)->change();
        });
    }

    public function down(): void
    {
        Schema::table('tournaments', function (Blueprint $table): void {
            $table->dropUnique(['public_id']);
            $table->dropColumn(['public_id', 'published_at']);
        });
    }
};
