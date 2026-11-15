/**
 * @fileoverview Shared helpers used by streaming chat service connections.
 */

/**
 * Picks a stable fallback colour for a chat username.
 * @param {string} username Display name of the sender.
 * @returns {string} CSS colour.
 */
function StreamingChatColorFor(username)
{
    const palette = ['#ff6b6b', '#ffd43b', '#51cf66', '#6ee7ff', '#b197fc', '#ff922b', '#f783ac'];
    let hash = 0;

    for (let i = 0; i < username.length; i++)
    {
        hash = (hash * 31 + username.charCodeAt(i)) >>> 0;
    }

    return palette[hash % palette.length];
}
