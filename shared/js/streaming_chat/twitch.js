/**
 * @fileoverview Twitch streaming chat connection.
 */

/**
 * Owns the network connection to Twitch IRC and emits normalised messages.
 *
 * Other services (YouTube, Kick, ...) can add their own connection module next
 * to this one and expose the same handler-based interface. The connection is
 * read-only and does not require an account or OAuth token.
 */
class TwitchChatConnection
{
    /**
     * Creates a disconnected Twitch chat connection.
     * @param {Object} handlers Callbacks for connection events.
     * @param {function(Object): void} [handlers.onMessage] Receives a normalised chat message.
     * @param {function(string): void} [handlers.onStatus] Receives connection status text.
     * @param {function(): void} [handlers.onChannelChanged] Called after the channel actually changes.
     */
    constructor(handlers = {})
    {
        this.onMessage = handlers.onMessage || (() => {});
        this.onStatus = handlers.onStatus || (() => {});
        this.onChannelChanged = handlers.onChannelChanged || (() => {});

        this.channel = '';

        this.socket = null;
        this.reconnectTimer = null;
        this.shouldReconnect = false;
        this.reconnectDelayMs = 5000;
    }

    /**
     * Applies overlay settings to the Twitch connection.
     * @param {Object} settings Streaming chat settings payload.
     */
    Configure(settings)
    {
        this.SetChannel(settings.twitch ?? settings.channel ?? '');
    }

    /**
     * Selects the channel to follow, reconnecting only when it changes.
     * @param {string} channel Channel name; an empty string disconnects.
     */
    SetChannel(channel)
    {
        const next = (channel || '').trim().replace(/^#/, '').toLowerCase();

        if (next === this.channel)
        {
            return;
        }

        this.channel = next;

        this._disconnect();
        this.onChannelChanged();

        if (this.channel === '')
        {
            return;
        }

        this.shouldReconnect = true;
        this._connect();
    }

    /**
     * Disconnects the current socket without forgetting the channel.
     */
    _disconnect()
    {
        this.shouldReconnect = false;

        if (this.reconnectTimer !== null)
        {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }

        if (this.socket)
        {
            this.socket.close();
            this.socket = null;
        }

        this.onStatus('');
    }

    /**
     * Opens the IRC websocket and joins the configured channel.
     */
    _connect()
    {
        const nick = 'justinfan' + Math.floor(Math.random() * 100000);

        this.onStatus('Connecting…');

        const socket = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
        this.socket = socket;

        socket.onopen = () =>
        {
            if (this.socket !== socket)
            {
                return;
            }

            socket.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
            socket.send(`NICK ${nick}`);
            socket.send(`JOIN #${this.channel}`);
        };

        socket.onmessage = (event) =>
        {
            if (this.socket !== socket)
            {
                return;
            }

            for (const line of event.data.split('\r\n'))
            {
                if (line !== '')
                {
                    this._handleLine(line);
                }
            }
        };

        socket.onclose = () =>
        {
            if (this.socket !== socket)
            {
                return;
            }

            this.socket = null;
            this.onStatus('Disconnected');

            if (this.shouldReconnect && this.reconnectTimer === null)
            {
                this.reconnectTimer = setTimeout(() =>
                {
                    this.reconnectTimer = null;
                    this._connect();
                }, this.reconnectDelayMs);
            }
        };

        socket.onerror = () =>
        {
            // onclose handles reconnection
        };
    }

    /**
     * Handles one IRC line from the Twitch server.
     * @param {string} line Raw IRC line without the trailing CRLF.
     */
    _handleLine(line)
    {
        // Keep the connection alive
        if (line.startsWith('PING '))
        {
            this.socket.send('PONG ' + line.slice(5));
            return;
        }

        const parsed = this._parseTags(line);
        const tags = parsed.tags;
        const rest = parsed.rest;

        // Joined the channel successfully
        if (rest.includes(' JOIN #'))
        {
            this.onStatus('');
            return;
        }

        // Surface channel errors such as a suspended or deleted channel
        const notice = rest.match(/^:tmi\.twitch\.tv NOTICE [^ ]+ :(.*)$/);
        if (notice !== null)
        {
            this.onStatus(notice[1]);
            return;
        }

        const message = rest.match(/^:([^!]+)![^ ]+ PRIVMSG #[^ ]+ :(.*)$/);
        if (message === null)
        {
            return;
        }

        const username = tags['display-name'] || message[1];
        const rawText = message[2];
        const isAction = rawText.startsWith('\u0001ACTION ');
        const text = isAction ? rawText.slice(8) : rawText;

        this.onStatus('');
        this.onMessage({
            username: username,
            color: tags['color'] || StreamingChatColorFor(username),
            text: text,
            isAction: isAction,
            emotes: this._parseEmotes(tags['emotes'] || '', text)
        });
    }

    /**
     * Splits the IRCv3 tag prefix from the rest of a line.
     * @param {string} line Raw IRC line.
     * @returns {{tags: Object<string, string>, rest: string}} Parsed tags and remaining line.
     */
    _parseTags(line)
    {
        const tags = {};

        if (!line.startsWith('@'))
        {
            return { tags: tags, rest: line };
        }

        const end = line.indexOf(' ');
        if (end < 0)
        {
            return { tags: tags, rest: line };
        }

        for (const part of line.slice(1, end).split(';'))
        {
            const separator = part.indexOf('=');
            if (separator < 0)
            {
                continue;
            }

            tags[part.slice(0, separator)] = part.slice(separator + 1);
        }

        return { tags: tags, rest: line.slice(end + 1) };
    }

    /**
     * Parses the `emotes` tag into ordered character ranges and image URLs.
     * @param {string} emotesTag Raw `emotes` tag value.
     * @param {string} text Message body.
     * @returns {Array<{start: number, end: number, url: string, alt: string}>} Parsed emotes.
     */
    _parseEmotes(emotesTag, text)
    {
        const emotes = [];

        if (emotesTag === '')
        {
            return emotes;
        }

        for (const group of emotesTag.split('/'))
        {
            const separator = group.indexOf(':');
            if (separator < 0)
            {
                continue;
            }

            const id = group.slice(0, separator);

            for (const range of group.slice(separator + 1).split(','))
            {
                const dash = range.indexOf('-');
                if (dash < 0)
                {
                    continue;
                }

                const start = parseInt(range.slice(0, dash), 10);
                const end = parseInt(range.slice(dash + 1), 10);

                if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || end < start || end >= text.length)
                {
                    continue;
                }

                emotes.push({
                    start: start,
                    end: end,
                    url: `https://static-cdn.jtvnw.net/emoticons/v2/${id}/default/dark/1.0`,
                    alt: text.slice(start, end + 1)
                });
            }
        }

        emotes.sort((a, b) => a.start - b.start);

        return emotes;
    }

    /**
     * Closes the connection and disables automatic reconnects.
     */
    destroy()
    {
        this._disconnect();
    }
}
