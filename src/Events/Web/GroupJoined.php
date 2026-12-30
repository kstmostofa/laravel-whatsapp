<?php

declare(strict_types=1);

namespace Kstmostofa\LaravelWhatsApp\Events\Web;

use Illuminate\Contracts\Broadcasting\ShouldBroadcast;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;
use Kstmostofa\LaravelWhatsApp\Broadcasting\BroadcastsToSession;
use Kstmostofa\LaravelWhatsApp\Events\Concerns\ReadsGroupNotification;

/**
 * Someone joined a group: an admin added them, or they used an invite link.
 * `participants()` are the people who joined; `addedBy()` is the admin who
 * added them.
 *
 * `$payload`: id, chatId, type, author, recipientIds, body, timestamp.
 */
class GroupJoined implements ShouldBroadcast
{
    use BroadcastsToSession, Dispatchable, ReadsGroupNotification, SerializesModels;

    /**
     * @param  array<string, mixed>  $payload
     */
    public function __construct(
        public string $sessionId,
        public array $payload,
    ) {}

    /** True when they joined on their own, through an invite link or a community. */
    public function viaInviteLink(): bool
    {
        return in_array($this->type(), ['invite', 'linked_group_join'], true);
    }

    /** The admin who added them, or null when they joined on their own. */
    public function addedBy(): ?string
    {
        return ! $this->viaInviteLink() && $this->actedOnOthers() ? $this->author() : null;
    }

    public function broadcastAs(): string
    {
        return 'group.joined';
    }
}
