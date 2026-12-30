/**
 * Group notifications — someone joined, left, was made admin, or the group's
 * settings changed.
 *
 * whatsapp-web.js hands these over as `GroupNotification` objects whose IDs
 * are sometimes strings and sometimes WID objects (recipients in particular),
 * so everything is flattened to plain `user@server` strings before it goes on
 * the event stream.
 */

const { serializeMessageId, serializeWid } = require('./wa-id');

/**
 * @param {object} n  whatsapp-web.js GroupNotification
 * @returns {{id: ?string, chatId: ?string, type: ?string, author: ?string, recipientIds: string[], body: string, timestamp: ?number}}
 */
function serializeGroupNotification(n) {
  const notification = n || {};
  const recipients = Array.isArray(notification.recipientIds) ? notification.recipientIds : [];

  return {
    id: serializeMessageId(notification.id),
    // The group the notification belongs to.
    chatId: serializeWid(notification.chatId),
    // add | invite | linked_group_join | remove | leave | promote | demote |
    // subject | description | picture | announce | restrict | …
    type: typeof notification.type === 'string' && notification.type !== '' ? notification.type : null,
    // Who did it — the admin who added / removed / promoted, or the person
    // themselves when they joined by link or left.
    author: serializeWid(notification.author),
    // Who it happened to.
    recipientIds: recipients.map(serializeWid).filter(Boolean),
    // Extra content, e.g. the new subject on a `subject` update.
    body: typeof notification.body === 'string' ? notification.body : '',
    timestamp: typeof notification.timestamp === 'number' ? notification.timestamp : null,
  };
}

module.exports = { serializeGroupNotification };
