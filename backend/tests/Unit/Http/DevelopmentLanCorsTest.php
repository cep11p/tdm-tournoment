<?php

namespace Tests\Unit\Http;

use App\Support\Http\DevelopmentLanCors;
use PHPUnit\Framework\TestCase;

class DevelopmentLanCorsTest extends TestCase
{
    public function test_development_enables_the_private_origin_pattern(): void
    {
        $this->assertSame([DevelopmentLanCors::PATTERN], DevelopmentLanCors::patterns('local', null));
        $this->assertSame([DevelopmentLanCors::PATTERN], DevelopmentLanCors::patterns('local', 'false'));
    }

    public function test_valid_private_origins_match_in_development(): void
    {
        $this->assertTrue(DevelopmentLanCors::matches('http://192.168.1.166:5173'));
        $this->assertTrue(DevelopmentLanCors::matches('http://10.0.0.8:5173'));
        $this->assertTrue(DevelopmentLanCors::matches('http://172.16.0.4:5173'));
        $this->assertTrue(DevelopmentLanCors::matches('http://172.31.255.255:5173'));
        $this->assertTrue(DevelopmentLanCors::matches('http://192.168.0.0:5173'));
        $this->assertTrue(DevelopmentLanCors::matches('http://10.255.255.255:5173'));
    }

    public function test_invalid_octets_are_rejected(): void
    {
        $this->assertFalse(DevelopmentLanCors::matches('http://192.168.1.999:5173'));
        $this->assertFalse(DevelopmentLanCors::matches('http://192.168.256.1:5173'));
        $this->assertFalse(DevelopmentLanCors::matches('http://10.0.0.256:5173'));
        $this->assertFalse(DevelopmentLanCors::matches('http://172.16.0.300:5173'));
        $this->assertFalse(DevelopmentLanCors::matches('http://192.168.01.1:5173'));
    }

    public function test_public_origins_are_rejected(): void
    {
        $this->assertFalse(DevelopmentLanCors::matches('http://8.8.8.8:5173'));
        $this->assertFalse(DevelopmentLanCors::matches('http://example.com:5173'));
        $this->assertFalse(DevelopmentLanCors::matches('https://192.168.1.166:5173'));
        $this->assertFalse(DevelopmentLanCors::matches('http://172.15.0.4:5173'));
        $this->assertFalse(DevelopmentLanCors::matches('http://172.32.0.4:5173'));
    }

    public function test_unauthorized_ports_are_rejected(): void
    {
        $this->assertFalse(DevelopmentLanCors::matches('http://192.168.1.166:5174'));
        $this->assertFalse(DevelopmentLanCors::matches('http://192.168.1.166:80'));
        $this->assertFalse(DevelopmentLanCors::matches('http://192.168.1.166'));
        $this->assertFalse(DevelopmentLanCors::matches('http://192.168.1.166:5173/'));
    }

    public function test_e2e_environment_does_not_enable_lan_patterns(): void
    {
        $this->assertSame([], DevelopmentLanCors::patterns('local', 'true'));
        $this->assertSame([], DevelopmentLanCors::patterns('local', true));
    }

    public function test_production_and_testing_do_not_enable_lan_patterns(): void
    {
        $this->assertSame([], DevelopmentLanCors::patterns('production', null));
        $this->assertSame([], DevelopmentLanCors::patterns('testing', null));
        $this->assertSame([], DevelopmentLanCors::patterns('staging', null));
    }
}
