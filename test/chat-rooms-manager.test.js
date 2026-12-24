// src/Modules/ChatRoomsManager: the show's chat rooms and what is said in them.
// A room is either one made in Show Settings (CUSTOM) or a scene's own (SCENE,
// for a scene with its chat room turned on). Messages sent from the app are
// signed Control. A message sent to a room that is not there, or to a scene
// without a chat room, would sit in the show unseen, so those are refused.
// Run over a real temp database with a recording bus.
const test = require('node:test');
const assert = require('node:assert/strict');

const { QuietLogs, OpenShow } = require('./helpers/data-helpers');
QuietLogs();

const Show = require('../dist/common/show');

const Labels = (List) => List.map((Room) => Room.Label);
const Texts = (List) => List.map((Message) => Message.Message);

// --- The rooms ---------------------------------------------------------------

test('a new show has no rooms', async (t) => {
  assert.deepEqual(await OpenShow(t).Chat.GetAll(), []);
});

test('Create makes a custom room with the default icon and colour and announces', async (t) => {
  const { Chat, Bus } = OpenShow(t);
  const [Err, Room] = await Chat.Create({ Label: 'Crew' });
  assert.equal(Err, null);
  assert.deepEqual(Room, {
    RoomType: 'CUSTOM',
    RoomID: Room.RoomID,
    Label: 'Crew',
    Icon: Show.DEFAULT_CHAT_ROOM_ICON,
    Colour: Show.DEFAULT_CHAT_ROOM_COLOUR,
  });
  const [, Band] = await Chat.Create({ Label: 'Band', Icon: 'music-note', Colour: '#8E24AA' });
  assert.deepEqual([Band.Icon, Band.Colour], ['music-note', '#8E24AA']);
  assert.equal(Bus.Of('ChatRoomsUpdated').length, 2);
});

test('Create needs a label, and announces nothing when it refuses', async (t) => {
  const { Chat, Bus } = OpenShow(t);
  assert.deepEqual(await Chat.Create({}), ['A chat room label is required', null]);
  assert.deepEqual(await Chat.Create({ Label: '' }), ['A chat room label is required', null]);
  assert.deepEqual(Bus.Emitted, []);
});

test("GetAll lists the custom rooms first, then the scenes' rooms in scene order", async (t) => {
  const { Chat, Scenes } = OpenShow(t);
  const [, Stage] = await Scenes.Create({
    Label: 'Stage',
    HasChatRoom: true,
    Colour: '#43A047',
    Icon: 'star',
  });
  await Scenes.Create({ Label: 'Quiet' });
  const [, Wings] = await Scenes.Create({ Label: 'Wings', HasChatRoom: true });
  await Chat.Create({ Label: 'Crew' });
  await Chat.Create({ Label: 'Band' });
  const All = await Chat.GetAll();
  assert.deepEqual(Labels(All), ['Crew', 'Band', 'Stage', 'Wings']);
  assert.deepEqual(
    All.map((R) => R.RoomType),
    ['CUSTOM', 'CUSTOM', 'SCENE', 'SCENE']
  );
  assert.deepEqual(All[2], {
    RoomType: 'SCENE',
    RoomID: Stage.SceneID,
    Label: 'Stage',
    Icon: 'star',
    Colour: '#43A047',
  });
  assert.equal(All[3].RoomID, Wings.SceneID);
  // Reordering the scenes reorders their rooms.
  await Scenes.Reorder([Wings.SceneID, Stage.SceneID]);
  assert.deepEqual(Labels(await Chat.GetAll()).slice(2), ['Wings', 'Stage']);
});

test("turning a scene's chat room off removes it from the list and keeps what was said", async (t) => {
  const { Chat, Scenes } = OpenShow(t);
  const [, Stage] = await Scenes.Create({ Label: 'Stage', HasChatRoom: true });
  await Chat.Send('SCENE', Stage.SceneID, 'Standby');
  await Scenes.Update(Stage.SceneID, { HasChatRoom: false });
  assert.deepEqual(await Chat.GetAll(), []);
  assert.deepEqual(await Chat.Send('SCENE', Stage.SceneID, 'Hello?'), [
    'This scene has no chat room',
    null,
  ]);
  await Scenes.Update(Stage.SceneID, { HasChatRoom: true });
  assert.deepEqual(Texts((await Chat.GetMessages('SCENE', Stage.SceneID))[1]), ['Standby']);
});

test('Update changes a room, and announces; one that is not there is "Chat room not found"', async (t) => {
  const { Chat, Bus } = OpenShow(t);
  const [, Room] = await Chat.Create({ Label: 'Crew', Icon: 'person', Colour: '#111111' });
  Bus.Clear();
  const [Err, Changed] = await Chat.Update(Room.RoomID, { Label: 'Backstage' });
  assert.equal(Err, null);
  assert.deepEqual(
    [Changed.Label, Changed.Icon, Changed.Colour],
    ['Backstage', 'person', '#111111']
  );
  assert.equal(Bus.Of('ChatRoomsUpdated').length, 1);
  Bus.Clear();
  assert.deepEqual(await Chat.Update(404, { Label: 'x' }), ['Chat room not found', null]);
  assert.deepEqual(Bus.Emitted, []);
});

test('Delete removes a custom room and its messages only, not a scene room that has the same number', async (t) => {
  const { Chat, Scenes, Bus } = OpenShow(t);
  const [, Room] = await Chat.Create({ Label: 'Crew' });
  const [, Other] = await Chat.Create({ Label: 'Band' });
  const [, Scene] = await Scenes.Create({ Label: 'Stage', HasChatRoom: true });
  assert.equal(Scene.SceneID, Room.RoomID, 'ids are separate counters, so they can match');
  await Chat.Send('CUSTOM', Room.RoomID, 'crew message');
  await Chat.Send('CUSTOM', Other.RoomID, 'band message');
  await Chat.Send('SCENE', Scene.SceneID, 'stage message');
  Bus.Clear();
  assert.deepEqual(await Chat.Delete(Room.RoomID), [null, true]);
  assert.deepEqual(Labels(await Chat.GetAll()), ['Band', 'Stage']);
  assert.deepEqual((await Chat.GetMessages('CUSTOM', Room.RoomID))[1], []);
  assert.deepEqual(Texts((await Chat.GetMessages('CUSTOM', Other.RoomID))[1]), ['band message']);
  assert.deepEqual(Texts((await Chat.GetMessages('SCENE', Scene.SceneID))[1]), ['stage message']);
  assert.equal(Bus.Of('ChatRoomsUpdated').length, 1);
  Bus.Clear();
  assert.deepEqual(await Chat.Delete(Room.RoomID), ['Chat room not found', null]);
  assert.deepEqual(Bus.Emitted, []);
});

test('rooms keep their order after a delete, and a new one goes last', async (t) => {
  const { Chat } = OpenShow(t);
  await Chat.Create({ Label: 'A' });
  const [, B] = await Chat.Create({ Label: 'B' });
  await Chat.Create({ Label: 'C' });
  await Chat.Delete(B.RoomID);
  await Chat.Create({ Label: 'D' });
  assert.deepEqual(Labels(await Chat.GetAll()), ['A', 'C', 'D']);
});

// --- Messages ----------------------------------------------------------------

test('Send signs the message Control, stores it and announces which room changed', async (t) => {
  const { Chat, Bus } = OpenShow(t);
  const [, Room] = await Chat.Create({ Label: 'Crew' });
  Bus.Clear();
  const Before = Date.now();
  const [Err, Message] = await Chat.Send('CUSTOM', Room.RoomID, 'Standby for the interval');
  assert.equal(Err, null);
  assert.deepEqual(
    {
      RoomType: Message.RoomType,
      RoomID: Message.RoomID,
      AuthorLabel: Message.AuthorLabel,
      AuthorIcon: Message.AuthorIcon,
      AuthorColour: Message.AuthorColour,
      Message: Message.Message,
    },
    {
      RoomType: 'CUSTOM',
      RoomID: Room.RoomID,
      AuthorLabel: 'Control',
      AuthorIcon: 'gear-fill',
      AuthorColour: '#E53935',
      Message: 'Standby for the interval',
    }
  );
  assert.ok(Message.Timestamp >= Before);
  assert.equal(typeof Message.MessageID, 'number');
  assert.deepEqual(Bus.Of('ChatMessagesChanged'), [[{ RoomType: 'CUSTOM', RoomID: Room.RoomID }]]);
  assert.deepEqual(Bus.Of('ChatRoomsUpdated'), [], 'the rooms did not change');
  assert.deepEqual((await Chat.GetMessages('CUSTOM', Room.RoomID))[1], [Message]);
});

test("Send to a scene's room works for a scene with a chat room", async (t) => {
  const { Chat, Scenes, Bus } = OpenShow(t);
  const [, Stage] = await Scenes.Create({ Label: 'Stage', HasChatRoom: true });
  Bus.Clear();
  const [Err, Message] = await Chat.Send('SCENE', Stage.SceneID, 'Go');
  assert.equal(Err, null);
  assert.deepEqual([Message.RoomType, Message.RoomID], ['SCENE', Stage.SceneID]);
  assert.deepEqual(Bus.Of('ChatMessagesChanged'), [[{ RoomType: 'SCENE', RoomID: Stage.SceneID }]]);
});

test('Send is refused for a room or scene that is not there, or a scene without a chat room', async (t) => {
  const { Chat, Scenes, Bus } = OpenShow(t);
  const [, Quiet] = await Scenes.Create({ Label: 'Quiet' });
  Bus.Clear();
  assert.deepEqual(await Chat.Send('CUSTOM', 404, 'hello'), ['Chat room not found', null]);
  assert.deepEqual(await Chat.Send('SCENE', 404, 'hello'), ['Chat room not found', null]);
  assert.deepEqual(await Chat.Send('SCENE', Quiet.SceneID, 'hello'), [
    'This scene has no chat room',
    null,
  ]);
  assert.deepEqual(Bus.Emitted, []);
  assert.deepEqual((await Chat.GetMessages('SCENE', Quiet.SceneID))[1], []);
});

test('a custom room and a scene room with the same number are two rooms', async (t) => {
  const { Chat, Scenes } = OpenShow(t);
  const [, Room] = await Chat.Create({ Label: 'Crew' });
  const [, Scene] = await Scenes.Create({ Label: 'Stage', HasChatRoom: true });
  assert.equal(Room.RoomID, Scene.SceneID);
  await Chat.Send('CUSTOM', Room.RoomID, 'to the crew');
  await Chat.Send('SCENE', Scene.SceneID, 'to the stage');
  assert.deepEqual(Texts((await Chat.GetMessages('CUSTOM', Room.RoomID))[1]), ['to the crew']);
  assert.deepEqual(Texts((await Chat.GetMessages('SCENE', Scene.SceneID))[1]), ['to the stage']);
});

test("GetMessages lists a room's messages oldest first, even when sent in the same millisecond", async (t) => {
  const { Chat, Db } = OpenShow(t);
  const [, Room] = await Chat.Create({ Label: 'Crew' });
  const Insert = (Message, Timestamp) =>
    Db.Run(
      "INSERT INTO ChatMessages (RoomType, RoomID, AuthorLabel, AuthorIcon, AuthorColour, Message, Timestamp) VALUES ('CUSTOM', ?, 'a', 'b', 'c', ?, ?)",
      [Room.RoomID, Message, Timestamp]
    );
  await Insert('third', 300);
  await Insert('first', 100);
  await Insert('second a', 200);
  await Insert('second b', 200);
  assert.deepEqual(Texts((await Chat.GetMessages('CUSTOM', Room.RoomID))[1]), [
    'first',
    'second a',
    'second b',
    'third',
  ]);
});

test('GetMessages for a room with nothing in it, or none at all, is an empty list', async (t) => {
  const { Chat } = OpenShow(t);
  assert.deepEqual(await Chat.GetMessages('CUSTOM', 404), [null, []]);
  assert.deepEqual(await Chat.GetMessages('SCENE', 404), [null, []]);
});

test('a stored message with blank or damaged columns reads with safe defaults', async (t) => {
  const { Chat, Db } = OpenShow(t);
  const [, Room] = await Chat.Create({ Label: 'Crew' });
  await Db.Run(
    "INSERT INTO ChatMessages (RoomType, RoomID, AuthorLabel, AuthorIcon, AuthorColour, Message, Timestamp) VALUES ('MYSTERY', ?, '', ' ', '', 'hello', 'x')",
    [Room.RoomID]
  );
  await Db.Run("UPDATE ChatMessages SET RoomType = 'CUSTOM'");
  const [, [Message]] = await Chat.GetMessages('CUSTOM', Room.RoomID);
  assert.deepEqual(
    [
      Message.AuthorLabel,
      Message.AuthorIcon,
      Message.AuthorColour,
      Message.Message,
      Message.Timestamp,
    ],
    ['Unknown', 'person-fill', '#FFFFFF', 'hello', 0]
  );
});

test('messages are read from the database each time, so they are there after a restart', async (t) => {
  const { Chat, Scenes, Db, Bus, Lock } = OpenShow(t);
  const { CreateChatRoomsManager } = require('../dist/Modules/ChatRoomsManager');
  const [, Room] = await Chat.Create({ Label: 'Crew' });
  await Chat.Send('CUSTOM', Room.RoomID, 'before the restart');
  const Restarted = CreateChatRoomsManager({ Db, Broadcast: Bus, Lock, Scenes });
  assert.deepEqual(Labels(await Restarted.GetAll()), ['Crew']);
  assert.deepEqual(Texts((await Restarted.GetMessages('CUSTOM', Room.RoomID))[1]), [
    'before the restart',
  ]);
});

test('a message the database refuses is reported, and nothing is announced', async (t) => {
  const { Chat, Db, Bus } = OpenShow(t);
  const [, Room] = await Chat.Create({ Label: 'Crew' });
  await Db.Run('DROP TABLE ChatMessages');
  Bus.Clear();
  assert.deepEqual(await Chat.Send('CUSTOM', Room.RoomID, 'hello'), [
    'Failed to send the message',
    null,
  ]);
  assert.deepEqual(await Chat.GetMessages('CUSTOM', Room.RoomID), [
    'Failed to load the messages',
    null,
  ]);
  assert.deepEqual(Bus.Emitted, []);
});

// --- Reload ------------------------------------------------------------------

test("Reload reads the newly opened show's rooms and announces", async (t) => {
  const { Chat, Db, Bus } = OpenShow(t);
  await Chat.Create({ Label: 'Old show room' });
  await Db.Run("UPDATE CustomChatRooms SET Label = 'New show room'");
  Bus.Clear();
  await Chat.Reload();
  assert.deepEqual(Labels(await Chat.GetAll()), ['New show room']);
  assert.equal(Bus.Of('ChatRoomsUpdated').length, 1);
});
