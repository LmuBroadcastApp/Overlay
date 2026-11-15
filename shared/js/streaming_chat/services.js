/**
 * @fileoverview Streaming chat service registry.
 */

/**
 * Services the streaming chat panel connects to. Every service exposes the
 * same handler-based connection interface, so adding another provider only
 * requires a new connection module and an entry in this list.
 */
const StreamingChatServices =
[
    {
        id: 'twitch',
        label: 'Twitch',
        create: (handlers) => new TwitchChatConnection(handlers)
    },
    {
        id: 'youtube',
        label: 'YouTube',
        create: (handlers) => new YouTubeChatConnection(handlers)
    }
];
