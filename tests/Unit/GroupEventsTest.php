<?php

declare(strict_types=1);

namespace Kstmostofa\LaravelWhatsApp\Tests\Unit;

use Kstmostofa\LaravelWhatsApp\Console\Commands\WebListenCommand;
use Kstmostofa\LaravelWhatsApp\Events\Web\GroupAdminChanged;
use Kstmostofa\LaravelWhatsApp\Events\Web\GroupJoined;
use Kstmostofa\LaravelWhatsApp\Events\Web\GroupLeft;
use Kstmostofa\LaravelWhatsApp\Events\Web\GroupUpdated;
use Kstmostofa\LaravelWhatsApp\Tests\TestCase;
use PHPUnit\Framework\Attributes\DataProvider;
use ReflectionMethod;

class GroupEventsTest extends TestCase
{
    private const GROUP = '1203630000@g.us';

    private const ADMIN = '966511111111@c.us';

    private const MEMBER = '966522222222@c.us';

    /**
     * @param  array<string, mixed>  $overrides
     * @return array<string, mixed>
     */
    private function payload(array $overrides = []): array
    {
        return $overrides + [
            'id' => 'false_'.self::GROUP.'_ABC',
            'chatId' => self::GROUP,
            'type' => 'add',
            'author' => self::ADMIN,
            'recipientIds' => [self::MEMBER],
            'body' => '',
            'timestamp' => 1700000000,
        ];
    }

    /**
     * @return array<string, array{string, class-string}>
     */
    public static function sidecarEvents(): array
    {
        return [
            'group_join' => ['group_join', GroupJoined::class],
            'group_leave' => ['group_leave', GroupLeft::class],
            'group_admin_changed' => ['group_admin_changed', GroupAdminChanged::class],
            'group_update' => ['group_update', GroupUpdated::class],
        ];
    }

    /**
     * @param  class-string  $class
     */
    #[DataProvider('sidecarEvents')]
    public function test_the_listener_dispatches_each_sidecar_group_event(string $sidecarEvent, string $class): void
    {
        $seen = [];
        $this->app['events']->listen($class, function (object $event) use (&$seen) {
            $seen[] = [$event->sessionId, $event->groupId()];
        });

        $command = $this->app->make(WebListenCommand::class);
        (new ReflectionMethod($command, 'dispatchEvent'))->invoke(
            $command,
            $sidecarEvent,
            json_encode(['sessionId' => 'sales'] + $this->payload()),
            '*',
            config('laravel-whatsapp.web.events'),
            $this->app['events'],
        );

        $this->assertSame([['sales', self::GROUP]], $seen);
    }

    public function test_a_join_says_who_added_whom(): void
    {
        $event = new GroupJoined('main', $this->payload());

        $this->assertSame(self::GROUP, $event->groupId());
        $this->assertSame([self::MEMBER], $event->participants());
        $this->assertSame(self::ADMIN, $event->addedBy());
        $this->assertFalse($event->viaInviteLink());
        $this->assertSame(1700000000, $event->timestamp());
        $this->assertSame('group.joined', $event->broadcastAs());
    }

    public function test_joining_by_invite_link_has_nobody_who_added(): void
    {
        $event = new GroupJoined('main', $this->payload([
            'type' => 'invite',
            'author' => self::MEMBER,
            'recipientIds' => [self::MEMBER],
        ]));

        $this->assertTrue($event->viaInviteLink());
        $this->assertNull($event->addedBy());
        $this->assertSame([self::MEMBER], $event->participants());
    }

    public function test_a_removal_says_who_removed_whom(): void
    {
        $event = new GroupLeft('main', $this->payload(['type' => 'remove']));

        $this->assertTrue($event->wasRemoved());
        $this->assertSame(self::ADMIN, $event->removedBy());
        $this->assertSame([self::MEMBER], $event->participants());
    }

    public function test_leaving_on_your_own_has_nobody_who_removed(): void
    {
        $event = new GroupLeft('main', $this->payload([
            'type' => 'leave',
            'author' => self::MEMBER,
        ]));

        $this->assertFalse($event->wasRemoved());
        $this->assertNull($event->removedBy());
    }

    public function test_admin_changes_say_promoted_or_demoted(): void
    {
        $promoted = new GroupAdminChanged('main', $this->payload(['type' => 'promote']));
        $demoted = new GroupAdminChanged('main', $this->payload(['type' => 'demote']));

        $this->assertTrue($promoted->promoted());
        $this->assertFalse($promoted->demoted());
        $this->assertTrue($demoted->demoted());
        $this->assertSame(self::ADMIN, $promoted->author());
    }

    public function test_a_subject_update_carries_the_new_subject(): void
    {
        $event = new GroupUpdated('main', $this->payload(['type' => 'subject', 'body' => 'New name', 'recipientIds' => []]));

        $this->assertSame('subject', $event->type());
        $this->assertSame('New name', $event->body());
        $this->assertSame([], $event->participants());
    }

    public function test_malformed_payloads_do_not_throw(): void
    {
        $event = new GroupJoined('main', ['recipientIds' => 'nope', 'author' => ['x'], 'timestamp' => 'soon']);

        $this->assertNull($event->groupId());
        $this->assertNull($event->addedBy());
        $this->assertSame([], $event->participants());
        $this->assertSame('', $event->body());
        $this->assertNull($event->timestamp());
    }
}
