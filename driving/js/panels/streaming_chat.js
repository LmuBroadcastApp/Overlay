/**
 * @fileoverview Renders a live streaming chat feed panel.
 */

/**
 * Renders chat messages from every configured streaming chat service.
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
        this.connections = [];

        if (!this.element)
        {
            console.error(`StreamingChatPanel: Element ${selector} not found`);
            return;
        }

        this.messages = this.element.querySelector('.streaming-chat-messages');
        this.status = this.element.querySelector('.streaming-chat-status');
        this.maxMessages = 10;
        this.statuses = {};

        this.connections = StreamingChatServices.map((service) => ({
            service: service,
            connection: service.create({
                onMessage: (message) => this._addMessage(message),
                onStatus: (text) => this._setServiceStatus(service.id, text),
                onChannelChanged: () => this._clearMessages()
            })
        }));
    }

    /**
     * Applies the streaming chat settings to every service connection.
     * @param {Object} settings Streaming chat settings payload.
     */
    Configure(settings)
    {
        for (const entry of this.connections)
        {
            entry.connection.Configure(settings);
        }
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
     * @param {Array<{start: number, end: number, url: string, alt: string}>} emotes Ordered emotes.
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
            image.src = emote.url;
            image.alt = emote.alt;

            target.appendChild(image);
            cursor = emote.end + 1;
        }

        if (cursor < text.length)
        {
            target.appendChild(document.createTextNode(text.slice(cursor)));
        }
    }

    /**
     * Stores one service status and renders the combined status line.
     * @param {string} serviceId Service registry id.
     * @param {string} text Status text; an empty string clears it.
     */
    _setServiceStatus(serviceId, text)
    {
        this.statuses[serviceId] = text;

        if (!this.status)
        {
            return;
        }

        const parts = Object.values(this.statuses).filter((value) => value !== '');
        const combined = parts.join(' · ');

        this.status.textContent = combined;
        this.status.style.display = combined === '' ? 'none' : '';
    }

    /**
     * Closes every connection and disables automatic reconnects.
     */
    destroy()
    {
        for (const entry of this.connections)
        {
            entry.connection.destroy();
        }

        this._clearMessages();
    }
}
