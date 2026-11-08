/**
 * @fileoverview Renders a live Twitch chat feed panel.
 */

/**
 * Connects anonymously to Twitch IRC and renders incoming chat messages.
 *
 * The channel is received from the overlay settings. Chat is read-only and
 * does not require a Twitch account or OAuth token.
 */
class TwitchChatPanel
{
    /**
     * Creates a disconnected Twitch chat panel.
     * @param {string} selector CSS selector for the panel root element.
     * @param {StateManager} stateManager Shared state store.
     */
    constructor(selector, stateManager)
    {
        this.element = document.querySelector(selector);
        this.stateManager = stateManager;

        if (!this.element)
        {
            console.error(`TwitchChatPanel: Element ${selector} not found`);
            return;
        }

        this.messages = this.element.querySelector('.twitch-chat-messages');
        this.status = this.element.querySelector('.twitch-chat-status');

        this.channel = '';
        this.maxMessages = 10;

        this.socket = null;
        this.reconnectTimer = null;
        this.shouldReconnect = false;
        this.reconnectDelayMs = 5000;
    }

    /**
     * Selects the channel to follow, reconnecting only when it changes.
     * @param {string} channel Channel name; an empty string disconnects the panel.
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
        this._clearMessages();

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

        this._setStatus('');
    }

    /**
     * Removes every rendered chat message.
     */
    _clearMessages()
    {
        if (this.messages)
        {
            while (this.messages.firstChild)
            {
                this.messages.removeChild(this.messages.firstChild);
            }
        }
    }

    /**
     * Opens the IRC websocket and joins the configured channel.
     */
    _connect()
    {
        const nick = 'justinfan' + Math.floor(Math.random() * 100000);

        this._setStatus('Connecting…');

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
            this._setStatus('Disconnected');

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
            this._setStatus('');
            return;
        }

        // Surface channel errors such as a suspended or deleted channel
        const notice = rest.match(/^:tmi\.twitch\.tv NOTICE [^ ]+ :(.*)$/);
        if (notice !== null)
        {
            this._setStatus(notice[1]);
            return;
        }

        const message = rest.match(/^:([^!]+)![^ ]+ PRIVMSG #[^ ]+ :(.*)$/);
        if (message === null)
        {
            return;
        }

        const username = tags['display-name'] || message[1];
        const color = tags['color'] || this._colorFor(username);

        this._setStatus('');
        this._addMessage(username, color, message[2], tags['emotes'] || '');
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
     * Appends one chat message and trims the list to the message limit.
     * @param {string} username Display name of the sender.
     * @param {string} color Name colour supplied by Twitch or derived locally.
     * @param {string} text Raw message body.
     * @param {string} emotesTag Raw `emotes` tag value.
     */
    _addMessage(username, color, text, emotesTag)
    {
        const row = document.createElement('div');
        row.className = 'twitch-chat-message';

        // Render /me messages without the IRC action control code
        if (text.startsWith('\u0001ACTION '))
        {
            text = text.slice(8);
            row.classList.add('twitch-chat-action');
        }

        const name = document.createElement('span');
        name.className = 'twitch-chat-username';
        name.textContent = username;
        name.style.color = color;

        const body = document.createElement('span');
        body.className = 'twitch-chat-text';

        this._appendMessageText(body, text, emotesTag);

        row.appendChild(name);
        row.appendChild(document.createTextNode(': '));
        row.appendChild(body);

        this.messages.appendChild(row);

        while (this.messages.childElementCount > this.maxMessages)
        {
            this.messages.removeChild(this.messages.firstChild);
        }
    }

    /**
     * Renders text and its inline emotes as safe DOM nodes.
     * @param {HTMLElement} target Element receiving the message contents.
     * @param {string} text Message body.
     * @param {string} emotesTag Raw `emotes` tag value.
     */
    _appendMessageText(target, text, emotesTag)
    {
        const emotes = this._parseEmotes(emotesTag, text.length);
        let cursor = 0;

        for (const emote of emotes)
        {
            if (emote.start > cursor)
            {
                target.appendChild(document.createTextNode(text.slice(cursor, emote.start)));
            }

            const image = document.createElement('img');
            image.className = 'twitch-chat-emote';
            image.src = `https://static-cdn.jtvnw.net/emoticons/v2/${emote.id}/default/dark/1.0`;
            image.alt = text.slice(emote.start, emote.end + 1);

            target.appendChild(image);
            cursor = emote.end + 1;
        }

        if (cursor < text.length)
        {
            target.appendChild(document.createTextNode(text.slice(cursor)));
        }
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
     * Picks a stable fallback colour for users without a Twitch colour.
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
     * Updates the connection status line.
     * @param {string} text Status text; an empty string hides the line.
     */
    _setStatus(text)
    {
        if (!this.status)
        {
            return;
        }

        this.status.textContent = text;
        this.status.style.display = text === '' ? 'none' : '';
    }

    /**
     * Closes the connection and disables automatic reconnects.
     */
    destroy()
    {
        this._disconnect();
        this._clearMessages();
    }
}
