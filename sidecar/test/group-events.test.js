const assert = require('node:assert/strict');
const test = require('node:test');
const { serializeGroupNotification } = require('../group-events');

test('an admin adding someone keeps who added whom', () => {
  assert.deepEqual(
    serializeGroupNotification({
      id: { fromMe: false, remote: '1203630000@g.us', id: 'ABC', _serialized: 'false_1203630000@g.us_ABC' },
      chatId: '1203630000@g.us',
      type: 'add',
      author: '966511111111@c.us',
      recipientIds: ['966522222222@c.us'],
      body: '',
      timestamp: 1700000000,
    }),
    {
      id: 'false_1203630000@g.us_ABC',
      chatId: '1203630000@g.us',
      type: 'add',
      author: '966511111111@c.us',
      recipientIds: ['966522222222@c.us'],
      body: '',
      timestamp: 1700000000,
    },
  );
});

test('recipients that arrive as WID objects become plain IDs', () => {
  const out = serializeGroupNotification({
    chatId: { user: '1203630000', server: 'g.us' },
    type: 'remove',
    author: { _serialized: '966511111111@c.us' },
    recipientIds: [
      { server: 'c.us', user: '966522222222', _serialized: '966522222222@c.us' },
      { $1: '966533333333@c.us' },
      null,
    ],
  });

  assert.equal(out.chatId, '1203630000@g.us');
  assert.equal(out.author, '966511111111@c.us');
  assert.deepEqual(out.recipientIds, ['966522222222@c.us', '966533333333@c.us']);
});

test('missing fields fall back to nulls and empty values', () => {
  assert.deepEqual(serializeGroupNotification(undefined), {
    id: null,
    chatId: null,
    type: null,
    author: null,
    recipientIds: [],
    body: '',
    timestamp: null,
  });
});

test('a subject change carries the new subject as body', () => {
  const out = serializeGroupNotification({ chatId: '1203630000@g.us', type: 'subject', body: 'New name' });

  assert.equal(out.type, 'subject');
  assert.equal(out.body, 'New name');
});
