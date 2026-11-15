/**
 * @fileoverview YouTube live chat connection.
 */

/**
 * Finds the active live chat for a YouTube channel and polls it with the Data API.
 *
 * The connection uses an API key and a channel handle, resolves the current live
 * video, then emits normalised chat messages through the same handlers as the
 * other streaming chat services.
 */
class YouTubeChatConnection
{
    /**
     * Creates a disconnected YouTube chat connection.
     * @param {Object} handlers Callbacks for connection events.
     * @param {function(Object): void} [handlers.onMessage] Receives a normalised chat message.
     * @param {function(string): void} [handlers.onStatus] Receives connection status text.
     * @param {function(): void} [handlers.onChannelChanged] Called after the target actually changes.
     */
    constructor(handlers = {})
    {
        this.onMessage = handlers.onMessage || (() => {});
        this.onStatus = handlers.onStatus || (() => {});
        this.onChannelChanged = handlers.onChannelChanged || (() => {});

        this.apiKey = '';
        this.handle = '';
        this.channelId = '';
        this.chatId = '';
        this.pageToken = '';

        this.generation = 0;
        this.timer = null;
        this.controller = null;
        this.retryDelayMs = 5 * 60 * 1000;
    }

    /**
     * Applies overlay settings to the YouTube connection.
     * @param {Object} settings Streaming chat settings payload.
     */
    Configure(settings)
    {
        const apiKey = (settings.youtube_api_key || '').trim();
        const handle = YouTubeNormalizeHandle(settings.youtube || '');

        if (apiKey === this.apiKey && handle === this.handle)
        {
            return;
        }

        if (handle !== this.handle)
        {
            this.channelId = '';
        }

        this.apiKey = apiKey;
        this.handle = handle;

        this._stop();
        this.onChannelChanged();

        if (this.handle === '')
        {
            return;
        }

        if (this.apiKey === '')
        {
            this.onStatus('API key required');
            return;
        }

        this._detect();
    }

    /**
     * Stops the pending request, timer and reconnect loop.
     */
    _stop()
    {
        this.generation++;
        this.chatId = '';
        this.pageToken = '';

        if (this.timer !== null)
        {
            clearTimeout(this.timer);
            this.timer = null;
        }

        if (this.controller !== null)
        {
            this.controller.abort();
            this.controller = null;
        }

        this.onStatus('');
    }

    /**
     * Resolves the channel, finds the current live video and starts polling its chat.
     * @param {number} [gen] Connection generation captured before the async work.
     */
    async _detect(gen = this.generation)
    {
        this.onStatus('Finding live chat…');

        const controller = new AbortController();
        this.controller = controller;

        try
        {
            if (this.channelId === '')
            {
                const channels = await this._getJson('channels', { part: 'id', forHandle: '@' + this.handle }, controller.signal);
                if (gen !== this.generation) return;

                this.channelId = channels.items?.[0]?.id || '';

                if (this.channelId === '')
                {
                    this._waitForNextAttempt('Channel not found', gen);
                    return;
                }
            }

            const search = await this._getJson('search', {
                part: 'id',
                channelId: this.channelId,
                eventType: 'live',
                type: 'video',
                maxResults: '1'
            }, controller.signal);
            if (gen !== this.generation) return;

            const videoId = search.items?.[0]?.id?.videoId || '';

            if (videoId === '')
            {
                this._waitForNextAttempt('No active live stream', gen);
                return;
            }

            const videos = await this._getJson('videos', { part: 'liveStreamingDetails', id: videoId }, controller.signal);
            if (gen !== this.generation) return;

            this.chatId = videos.items?.[0]?.liveStreamingDetails?.activeLiveChatId || '';

            if (this.chatId === '')
            {
                this._waitForNextAttempt('Live chat not active', gen);
                return;
            }

            this.controller = null;
            this.pageToken = '';
            this.onStatus('');
            this._poll();
        }
        catch (error)
        {
            if (error.name === 'AbortError' || gen !== this.generation)
            {
                return;
            }

            this._waitForNextAttempt(error.message || 'YouTube API error', gen);
        }
    }

    /**
     * Fetches the next page of live chat messages and schedules the next poll.
     */
    async _poll()
    {
        const gen = this.generation;

        if (this.chatId === '')
        {
            return;
        }

        const params = {
            part: 'snippet,authorDetails',
            liveChatId: this.chatId,
            maxResults: '200'
        };

        if (this.pageToken !== '')
        {
            params.pageToken = this.pageToken;
        }

        const controller = new AbortController();
        this.controller = controller;

        try
        {
            const data = await this._getJson('liveChatMessages', params, controller.signal);
            if (gen !== this.generation) return;

            this.controller = null;

            if (data.offlineAt)
            {
                this.chatId = '';
                this._waitForNextAttempt('Live chat ended', gen);
                return;
            }

            this.pageToken = data.nextPageToken || this.pageToken;

            for (const item of data.items || [])
            {
                this._emitItem(item);
            }

            this.onStatus('');

            const pollingInterval = Number(data.pollingIntervalMillis) || 5000;
            const delay = Math.max(1000, Math.min(pollingInterval, 60000));

            this.timer = setTimeout(() =>
            {
                this.timer = null;
                this._poll();
            }, delay);
        }
        catch (error)
        {
            if (error.name === 'AbortError' || gen !== this.generation)
            {
                return;
            }

            this.controller = null;
            this.chatId = '';
            this.pageToken = '';
            this._waitForNextAttempt(error.message || 'YouTube chat error', gen);
        }
    }

    /**
     * Emits one normalised chat message from a YouTube live chat item.
     * @param {Object} item YouTube liveChatMessage resource.
     */
    _emitItem(item)
    {
        const snippet = item.snippet || {};
        const author = item.authorDetails || {};
        const text = snippet.displayMessage || '';

        if (text === '')
        {
            return;
        }

        const username = author.displayName || snippet.authorChannelId || 'Unknown';

        this.onMessage({
            username: username,
            color: StreamingChatColorFor(username),
            text: text,
            isAction: false,
            emotes: []
        });
    }

    /**
     * Schedules another live-chat lookup after the retry delay.
     * @param {string} text Status text to show while waiting.
     * @param {number} gen Connection generation the caller belongs to.
     */
    _waitForNextAttempt(text, gen)
    {
        if (gen !== this.generation)
        {
            return;
        }

        this.controller = null;
        this.onStatus(text);

        this.timer = setTimeout(() =>
        {
            this.timer = null;
            this._detect();
        }, this.retryDelayMs);
    }

    /**
     * Calls one YouTube Data API resource and returns its JSON response.
     * @param {string} resource Resource name such as `channels` or `liveChatMessages`.
     * @param {Object} params Query parameters for the request.
     * @param {AbortSignal} signal Signal used to cancel the request.
     * @returns {Promise<Object>} Parsed JSON response.
     */
    async _getJson(resource, params, signal)
    {
        const query = new URLSearchParams(params);
        query.set('key', this.apiKey);

        const response = await fetch(`https://www.googleapis.com/youtube/v3/${resource}?${query.toString()}`, { signal: signal });

        if (!response.ok)
        {
            let reason = `HTTP ${response.status}`;

            try
            {
                const body = await response.json();
                reason = body?.error?.errors?.[0]?.reason || body?.error?.message || reason;
            }
            catch (_)
            {
                // Keep the HTTP status when the body is not JSON.
            }

            throw new Error(`YouTube ${reason}`);
        }

        return response.json();
    }

    /**
     * Closes the connection and disables automatic reconnects.
     */
    destroy()
    {
        this._stop();
    }
}

/**
 * Normalises a YouTube handle, URL or @name to a bare handle.
 * @param {string} value User supplied handle.
 * @returns {string} Bare channel handle.
 */
function YouTubeNormalizeHandle(value)
{
    let handle = (value || '').trim();

    handle = handle.replace(/^https?:\/\/(www\.|m\.)?youtube\.com\//i, '');
    handle = handle.replace(/^@/, '');
    handle = handle.split(/[/?#]/)[0];

    return handle;
}
