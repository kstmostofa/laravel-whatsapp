<?php

declare(strict_types=1);

namespace Kstmostofa\LaravelWhatsApp\Events\Web;

use Illuminate\Contracts\Broadcasting\ShouldBroadcast;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;
use Kstmostofa\LaravelWhatsApp\Broadcasting\BroadcastsToSession;
use Kstmostofa\LaravelWhatsApp\Events\Concerns\ReadsGroupNotification;

/**
 * Group members were made admin or had admin removed. `participants()` are
 * the people affected; `author()` is the admin who did it.
 *
 * `$payload`: id, chatId, type, author, recipientIds, body, timestamp.
 */
class GroupAdminChanged implements ShouldBroadcast
{
    use BroadcastsToSession, Dispatchable, ReadsGroupNotification, SerializesModels;

    /**
     * @param  array<string, mixed>  $payload
     */
    public function __construct(
        public string $sessionId,
        public array $payload,
    ) {}

    public function promoted(): bool
    {
        return $this->type() === 'promote';
    }

    public function demoted(): bool
    {
        return $this->type() === 'demote';
    }

    public function broadcastAs(): string
    {
        return 'group.admin_changed';
    }
}
