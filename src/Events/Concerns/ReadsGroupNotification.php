<?php

declare(strict_types=1);

namespace Kstmostofa\LaravelWhatsApp\Events\Concerns;

/**
 * Accessors shared by the Web group events. They all carry the same payload:
 * id, chatId, type, author, recipientIds, body, timestamp.
 */
trait ReadsGroupNotification
{
    use ReadsPayload;

    /** The group's chat ID, e.g. `1203…@g.us`. */
    public function groupId(): ?string
    {
        return self::stringOrNull($this->payload['chatId'] ?? null);
    }

    /**
     * WhatsApp's notification type: `add`, `invite`, `linked_group_join`,
     * `remove`, `leave`, `promote`, `demote`, `subject`, `description`,
     * `picture`, `announce`, `restrict`.
     */
    public function type(): ?string
    {
        return self::stringOrNull($this->payload['type'] ?? null);
    }

    /**
     * Who did it: the admin who added, removed or promoted, or the person
     * themselves when they joined by link or left.
     */
    public function author(): ?string
    {
        return self::stringOrNull($this->payload['author'] ?? null);
    }

    /**
     * Who it happened to, as WhatsApp IDs.
     *
     * @return list<string>
     */
    public function participants(): array
    {
        $ids = $this->payload['recipientIds'] ?? [];

        if (! is_array($ids)) {
            return [];
        }

        return array_values(array_filter($ids, fn ($id) => is_string($id) && $id !== ''));
    }

    /** Extra content, e.g. the new subject on a `subject` update. */
    public function body(): string
    {
        return self::stringOrNull($this->payload['body'] ?? null) ?? '';
    }

    public function timestamp(): ?int
    {
        $timestamp = $this->payload['timestamp'] ?? null;

        return is_numeric($timestamp) ? (int) $timestamp : null;
    }

    /** True when the author acted on other people rather than on themselves. */
    protected function actedOnOthers(): bool
    {
        $author = $this->author();

        return $author !== null && $this->participants() !== [$author];
    }
}
