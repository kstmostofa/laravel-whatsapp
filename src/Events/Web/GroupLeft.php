<?php

declare(strict_types=1);

namespace Kstmostofa\LaravelWhatsApp\Events\Web;

use Illuminate\Contracts\Broadcasting\ShouldBroadcast;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;
use Kstmostofa\LaravelWhatsApp\Broadcasting\BroadcastsToSession;
use Kstmostofa\LaravelWhatsApp\Events\Concerns\ReadsGroupNotification;

/**
 * Someone left a group, or an admin removed them. `participants()` are the
 * people who are gone; `removedBy()` is the admin who removed them.
 *
 * `$payload`: id, chatId, type, author, recipientIds, body, timestamp.
 */
class GroupLeft implements ShouldBroadcast
{
    use BroadcastsToSession, Dispatchable, ReadsGroupNotification, SerializesModels;

    /**
     * @param  array<string, mixed>  $payload
     */
    public function __construct(
        public string $sessionId,
        public array $payload,
    ) {}

    /** True when an admin removed them, false when they left on their own. */
    public function wasRemoved(): bool
    {
        return $this->type() === 'remove' && $this->actedOnOthers();
    }

    /** The admin who removed them, or null when they left on their own. */
    public function removedBy(): ?string
    {
        return $this->wasRemoved() ? $this->author() : null;
    }

    public function broadcastAs(): string
    {
        return 'group.left';
    }
}
