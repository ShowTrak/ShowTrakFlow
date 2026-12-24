const test = require('node:test');
const assert = require('node:assert/strict');
const { injectedMarkup } = require('./helpers/ui-source');

// Covers src/UI/js/app/lib/chat-html.ts: how a chat room's messages are drawn.
// Messages from the same author, one after another, share a heading. An author
// is told apart by label, icon and colour together (a message carries no ID for
// who sent it), so a remote user renamed half way through the show starts a new
// heading rather than being merged into the old one. Messages are typed by
// other people on other devices: the text, the author's name, icon and colour
// are all untrusted.
//
// Pure functions, loaded from dist-test/.
const { ChatMessagesHtml } = require('../dist-test/UI/js/app/lib/chat-html.js');

const Message = (Extra = {}) => ({
  MessageID: 1,
  RoomType: 'CUSTOM',
  RoomID: 1,
  AuthorLabel: 'Control',
  AuthorIcon: 'person-fill',
  AuthorColour: '#5B8DEF',
  Message: 'Hello',
  Timestamp: Date.UTC(2026, 11, 24, 19, 30),
  ...Extra,
});

const Count = (Html, Pattern) => (Html.match(Pattern) || []).length;

test('a room with no messages says so', () => {
  assert.match(ChatMessagesHtml([]), /No messages yet/);
  assert.doesNotMatch(ChatMessagesHtml([]), /flow-chat-message/);
});

test('a message shows its text and when it was sent, under its author', () => {
  const Html = ChatMessagesHtml([Message()]);
  assert.match(
    Html,
    /<div class="flow-chat-author"><i class="bi bi-person-fill" style="color:#5B8DEF" aria-hidden="true"><\/i>Control<\/div>/
  );
  assert.match(Html, /<span class="flow-chat-text">Hello<\/span>/);
  assert.match(Html, /<span class="flow-chat-time text-muted">[^<]*\d[^<]*<\/span>/);
});

test('messages in a row from one author share one heading', () => {
  const Html = ChatMessagesHtml([
    Message({ MessageID: 1, Message: 'One' }),
    Message({ MessageID: 2, Message: 'Two' }),
    Message({ MessageID: 3, Message: 'Three' }),
  ]);
  assert.equal(Count(Html, /flow-chat-author/g), 1);
  assert.equal(Count(Html, /flow-chat-message /g), 3);
});

test('a new author, or the same one coming back after another, gets a heading each time', () => {
  const Other = { AuthorLabel: 'Stage Left', AuthorIcon: 'megaphone', AuthorColour: '#43A047' };
  const Html = ChatMessagesHtml([
    Message({ Message: 'a' }),
    Message({ Message: 'b', ...Other }),
    Message({ Message: 'c' }),
  ]);
  assert.equal(Count(Html, /flow-chat-author/g), 3);
});

test('an author whose icon or colour changed is a new author, even with the same name', () => {
  for (const Change of [
    { AuthorIcon: 'star' },
    { AuthorColour: '#000000' },
    { AuthorLabel: 'Ctrl' },
  ]) {
    const Html = ChatMessagesHtml([Message(), Message(Change)]);
    assert.equal(Count(Html, /flow-chat-author/g), 2, JSON.stringify(Change));
  }
});

test('a message, name, icon or colour with markup in it is escaped', () => {
  for (const Bad of ['<img src=x onerror=alert(1)>', '"onmouseover="x']) {
    const Html = ChatMessagesHtml([
      Message({ Message: Bad, AuthorLabel: Bad, AuthorIcon: Bad, AuthorColour: Bad }),
      Message({ Message: Bad, AuthorLabel: 'Else' }),
    ]);
    assert.deepEqual(injectedMarkup(Html), [], Bad);
  }
  const Html = ChatMessagesHtml([Message({ Message: '<b>hi</b> & bye' })]);
  assert.match(Html, /<span class="flow-chat-text">&lt;b&gt;hi&lt;\/b&gt; &amp; bye<\/span>/);
});

test('a message with a time that is not one shows no time rather than "Invalid Date"', () => {
  for (const Timestamp of [NaN, Infinity]) {
    const Html = ChatMessagesHtml([Message({ Timestamp })]);
    assert.match(Html, /<span class="flow-chat-time text-muted"><\/span>/);
    assert.doesNotMatch(Html, /Invalid/);
  }
});
