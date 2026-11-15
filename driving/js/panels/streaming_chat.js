/**
 * @fileoverview Renders a live streaming chat feed panel.
 */

    /**
     * Renders chat messages emitted by a {@link TwitchChatConnection}.
     *
     * The channel is received from the overlay settings. Service connections live
     * in the shared streaming chat modules so other pages and services can reuse them.
     */
class StreamingChatPanel
{
    /**
     * Creates a disconnected streaming chat panel.
     * @param {string} selector CSS selector for the panel root element.
     * @param {StateManager} stateManager Shared state store.
     */
    constructor(selector, stateManager)
    {
        this.element = document.querySelector(selector);
        this.stateManager = stateManager;

        if (!this.element)
        {
            console.error(`StreamingChatPanel: Element ${selector} not found`);
            return;
        }

        this.messages = this.element.querySelector('.streaming-chat-messages');
        this.status = this.element.querySelector('.streaming-chat-status');

        this.maxMessages = 10;

        this.connection = new TwitchChatConnection({
            onMessage: (message) => this._addMessage(message),
            onStatus: (text) => this._setStatus(text),
            onChannelChanged: () => this._clearMessages()
        });
    }

    /**
     * Selects the channel to follow, reconnecting only when it changes.
     * @param {string} channel Channel name; an empty string disconnects the panel.
     */
    SetChannel(channel)
    {
        this.connection.SetChannel(channel);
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
     * Appends one chat message and trims the list to the message limit.
     * @param {{username: string, color: string, text: string, isAction: boolean, emotes: Array}} message Chat message.
     */
    _addMessage(message)
    {
        const row = document.createElement('div');
        row.className = 'streaming-chat-message';

        if (message.isAction)
        {
            row.classList.add('streaming-chat-action');
        }

        const name = document.createElement('span');
        name.className = 'streaming-chat-username';
        name.textContent = message.username;
        name.style.color = message.color;

        const body = document.createElement('span');
        body.className = 'streaming-chat-text';

        this._appendMessageText(body, message.text, message.emotes);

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
     * @param {Array<{id: string, start: number, end: number}>} emotes Ordered emote ranges.
     */
    _appendMessageText(target, text, emotes)
    {
        let cursor = 0;

        for (const emote of emotes)
        {
            if (emote.start > cursor)
            {
                target.appendChild(document.createTextNode(text.slice(cursor, emote.start)));
            }

            const image = document.createElement('img');
            image.className = 'streaming-chat-emote';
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
        this.connection.destroy();
        this._clearMessages();
    }
}
