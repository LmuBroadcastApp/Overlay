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
            color: tags['color'] || this._colorFor(username),
            text: text,
            isAction: isAction,
            emotes: this._parseEmotes(tags['emotes'] || '', text.length)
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
     * Parses the `emotes` tag into ordered character ranges.
     * @param {string} emotesTag Raw `emotes` tag value.
     * @param {number} textLength Length of the message body.
     * @returns {Array<{id: string, start: number, end: number}>} Parsed emote ranges.
     */
    _parseEmotes(emotesTag, textLength)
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

                if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || end < start || end >= textLength)
                {
                    continue;
                }

                emotes.push({ id: id, start: start, end: end });
            }
        }

        emotes.sort((a, b) => a.start - b.start);

        return emotes;
    }

    /**
     * Picks a stable fallback colour for users without a service colour.
     * @param {string} username Display name of the sender.
     * @returns {string} CSS colour.
     */
    _colorFor(username)
    {
        const palette = ['#ff6b6b', '#ffd43b', '#51cf66', '#6ee7ff', '#b197fc', '#ff922b', '#f783ac'];
        let hash = 0;

        for (let i = 0; i < username.length; i++)
        {
            hash = (hash * 31 + username.charCodeAt(i)) >>> 0;
        }

        return palette[hash % palette.length];
    }

    /**
     * Closes the connection and disables automatic reconnects.
     */
    destroy()
    {
        this._disconnect();
    }
}
