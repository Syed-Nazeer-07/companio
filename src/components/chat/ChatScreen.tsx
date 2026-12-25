import React, { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { ChatMessage } from '../../types';
import { dbService } from '../../services/dbService';

const EXAMPLES = ['Open Downloads', 'Set volume to 40%', 'Search the web for Python tutorials', 'What is 18% of 2400?'];
const OUTCOMES = { verified: 'Done', sent: 'Sent', failed: 'Failed', unverified: 'Not verified', stopped: 'Stopped' };

interface Props {
  /** The reply being worked on, rendered under the saved messages. */
  live: React.ReactNode;
  composer: React.ReactNode;
  busy: boolean;
  /** When the current request started; a saved reply newer than this replaces the live one. */
  turnStartedAt: number;
  onExample: (text: string) => void;
  onNewThread: () => void;
}

export const ChatScreen: React.FC<Props> = ({ live, composer, busy, turnStartedAt, onExample, onNewThread }) => {
  const [, setRevision] = useState(0);
  const [search, setSearch] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const refresh = () => setRevision(value => value + 1);
    // "companio-history" is this window; "storage" is the desktop assistant window.
    window.addEventListener('companio-history', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('companio-history', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  const all = dbService.getMessages();
  const current = dbService.currentThreadId();
  const messages = all.filter(message => (message.threadId || '') === current);
  const threads = new Map<string, ChatMessage[]>();
  for (const message of all) {
    const id = message.threadId || '';
    threads.set(id, [...(threads.get(id) || []), message]);
  }
  const history = [...threads.entries()]
    .filter(([, items]) => items.some(item => item.content.toLowerCase().includes(search.trim().toLowerCase())))
    .sort((a, b) => b[1][b[1].length - 1].timestamp - a[1][a[1].length - 1].timestamp);

  const last = messages[messages.length - 1];
  const answered = !busy && !!last && last.sender !== 'user' && last.timestamp >= turnStartedAt;

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); });

  return (
    <div className="chat-layout">
      <aside className="chat-threads" aria-label="Conversations">
        <button type="button" className="chat-new" onClick={onNewThread} disabled={busy}><Plus className="h-4 w-4" />New chat</button>
        <input type="search" className="chat-search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search chats" aria-label="Search chats" />
        {history.map(([id, items]) => (
          <button type="button" key={id || 'first'} disabled={busy} aria-current={id === current ? 'true' : undefined}
            className="chat-thread-link" onClick={() => dbService.selectThread(id)}>
            {(items.find(item => item.sender === 'user') || items[0]).content}
          </button>
        ))}
      </aside>
      <div className="chat-main">
        <div className="chat-messages">
          {messages.length === 0 && !busy && (
            <div className="chat-empty">
              <h1>What can I help with?</h1>
              <div>{EXAMPLES.map(text => <button type="button" key={text} onClick={() => onExample(text)}>{text}</button>)}</div>
            </div>
          )}
          {messages.map(message => message.sender === 'user' ? (
            <p key={message.id} className="chat-you">{message.content}</p>
          ) : (
            <div key={message.id} className={'chat-reply' + (message.status === 'error' ? ' is-error' : '')}>
              <img src={import.meta.env.BASE_URL + 'companio-icon.svg'} alt="Companio" />
              <div>
                <p>{message.content}</p>
                {message.taskReceipt && message.taskReceipt.steps.length > 0 && (
                  <ul className="chat-receipt">
                    {message.taskReceipt.steps.map((step, index) => (
                      <li key={index} data-outcome={step.outcome}><span>{step.description}</span><small>{OUTCOMES[step.outcome]}</small></li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ))}
          {!answered && <div className="chat-live">{live}</div>}
          <div ref={endRef} />
        </div>
        <div className="chat-composer">{composer}</div>
      </div>
    </div>
  );
};
