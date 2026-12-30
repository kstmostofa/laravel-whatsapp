<?php

declare(strict_types=1);

namespace Kstmostofa\LaravelWhatsApp\Events\Web;

use Illuminate\Contracts\Broadcasting\ShouldBroadcast;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;
use Kstmostofa\LaravelWhatsApp\Broadcasting\BroadcastsToSession;
use Kstmostofa\LaravelWhatsApp\Events\Concerns\ReadsGroupNotification;

/**
 * A group setting changed. `type()` says which: `subject`, `description`,
 * `picture`, `announce` (who can send) or `restrict` (who can edit info).
 * `body()` holds the new subject on a `subject` change.
 *
 * `$payload`: id, chatId, type, author, recipientIds, body, timestamp.
 */
class GroupUpdated implements ShouldBroadcast
{
    use BroadcastsToSession, Dispatchable, ReadsGroupNotification, SerializesModels;

    /**
     * @param  array<string, mixed>  $payload
     */
    public function __construct(
        public string $sessionId,
        public array $payload,
    ) {}

    public function broadcastAs(): string
    {
        return 'group.updated';
    }
}
