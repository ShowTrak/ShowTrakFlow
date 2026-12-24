// How a chat room's messages are drawn: one after another from the same author
// share one heading.
import { Safe } from '@showtrak/protocol/ui/html';
import { FormatNoteTime } from './group-html';
import { EmptyListHtml } from './side-row';
import type { ChatMessageView } from '@showtrak/protocol/flow';

// Who sent it, as they were at the time: messages carry no ID for their author.
const AuthorOf = (Message: ChatMessageView): string =>
  [Message.AuthorLabel, Message.AuthorIcon, Message.AuthorColour].join('\n');

export function ChatMessagesHtml(Messages: readonly ChatMessageView[]): string {
  if (!Messages.length) return EmptyListHtml('No messages yet');
  return Messages.map((Message, Index) => {
    const Before = Messages[Index - 1];
    const Heading =
      Before && AuthorOf(Before) === AuthorOf(Message)
        ? ''
        : `<div class="flow-chat-author"><i class="bi bi-${Safe(Message.AuthorIcon)}" style="color:${Safe(Message.AuthorColour)}" aria-hidden="true"></i>${Safe(Message.AuthorLabel)}</div>`;
    return `${Heading}<div class="flow-chat-message bg-ghost rounded p-2">
      <span class="flow-chat-text">${Safe(Message.Message)}</span>
      <span class="flow-chat-time text-muted">${Safe(FormatNoteTime(Message.Timestamp))}</span>
    </div>`;
  }).join('');
}
