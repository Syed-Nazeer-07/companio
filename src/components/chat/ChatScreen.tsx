import React, { useEffect, useRef, useState } from 'react';
import { BookmarkPlus, Check, Pencil, Pin, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { ChatMessage } from '../../types';
import { dbService } from '../../services/dbService';
import { MarkdownText } from './MarkdownText';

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
  onRerun?: (query: string) => void;
  onSaveRoutine?: (query: string) => void;
}

export const ChatScreen: React.FC<Props> = ({
  live,
  composer,
  busy,
  turnStartedAt,
  onExample,
  onNewThread,
  onRerun,
  onSaveRoutine
}) => {
  const [, setRevision] = useState(0);
  const [search, setSearch] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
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
  const threadMeta = dbService.getThreadMeta();
  const current = dbService.currentThreadId();
  const messages = all.filter(message => (message.threadId || '') === current);
  const threads = new Map<string, ChatMessage[]>();
  for (const message of all) {
    const id = message.threadId || '';
    threads.set(id, [...(threads.get(id) || []), message]);
  }
  const needle = search.trim().toLowerCase();
  const history = [...threads.entries()]
    .filter(([id, items]) => {
      if (!needle) return true;
      const customTitle = threadMeta[id]?.title?.toLowerCase() || '';
      return customTitle.includes(needle) || items.some(item => item.content.toLowerCase().includes(needle));
    })
    .sort((a, b) => {
      const pinA = threadMeta[a[0]]?.pinned ? 1 : 0;
      const pinB = threadMeta[b[0]]?.pinned ? 1 : 0;
      if (pinA !== pinB) return pinB - pinA;
      return b[1][b[1].length - 1].timestamp - a[1][a[1].length - 1].timestamp;
    });

  const last = messages[messages.length - 1];
  const answered = !busy && !!last && last.sender !== 'user' && last.timestamp >= turnStartedAt;

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); });

  const threadTitle = (id: string, items: ChatMessage[]) =>
    threadMeta[id]?.title || (items.find(item => item.sender === 'user') || items[0]).content;

  const findPrecedingUserQuery = (index: number): string | null => {
    for (let i = index - 1; i >= 0; i--) {
      if (messages[i].sender === 'user' && messages[i].content.trim()) {
        return messages[i].content.trim();
      }
    }
    return null;
  };

  const commitRename = (id: string) => {
    dbService.renameThread(id, renameDraft);
    setRenamingId(null);
    setRenameDraft('');
  };

  const cancelRename = () => {
    setRenamingId(null);
    setRenameDraft('');
  };

  return (
    <div className="chat-layout">
      <aside className="chat-threads" aria-label="Conversations">
        <button type="button" className="chat-new" onClick={onNewThread} disabled={busy}><Plus className="h-4 w-4" />New chat</button>
        <input type="search" className="chat-search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search chats" aria-label="Search chats" />
        {history.map(([id, items]) => {
          const isPinned = Boolean(threadMeta[id]?.pinned);
          const isCurrent = id === current;
          const isRenaming = renamingId === id;
          const label = threadTitle(id, items);

          return (
            <div
              key={id || 'first'}
              className="group flex flex-none items-center gap-0.5 rounded-lg pr-1"
              style={{
                background: isCurrent ? 'var(--studio-surface-2)' : undefined
              }}
            >
              {isRenaming ? (
                <form
                  className="flex min-w-0 flex-1 items-center gap-0.5 px-1 py-1"
                  onSubmit={event => {
                    event.preventDefault();
                    commitRename(id);
                  }}
                >
                  <input
                    type="text"
                    value={renameDraft}
                    maxLength={80}
                    autoFocus
                    disabled={busy}
                    aria-label="Rename chat"
                    onChange={event => setRenameDraft(event.target.value)}
                    onKeyDown={event => {
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        cancelRename();
                      }
                    }}
                    className="min-w-0 flex-1 rounded px-1.5 py-0.5 text-[12px]"
                    style={{
                      background: 'var(--studio-bg)',
                      color: 'var(--studio-ink)',
                      border: '1px solid var(--studio-border-strong)'
                    }}
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    aria-label="Save chat title"
                    title="Save"
                    className="shrink-0 rounded p-1 disabled:opacity-40"
                    style={{ color: 'var(--studio-success)' }}
                  >
                    <Check className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={cancelRename}
                    aria-label="Cancel rename"
                    title="Cancel"
                    className="shrink-0 rounded p-1 disabled:opacity-40"
                    style={{ color: 'var(--studio-muted)' }}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    aria-current={isCurrent ? 'true' : undefined}
                    onClick={() => dbService.selectThread(id)}
                    title={label}
                    className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden rounded-lg px-2.5 py-2 text-left text-[12.5px] transition-colors disabled:opacity-50"
                    style={{
                      color: isCurrent ? 'var(--studio-ink)' : 'var(--studio-muted)',
                      fontWeight: isCurrent ? 600 : 400
                    }}
                  >
                    {isPinned && (
                      <Pin
                        className="h-3 w-3 shrink-0"
                        style={{ color: 'var(--studio-accent)' }}
                        aria-label="Pinned"
                      />
                    )}
                    <span className="truncate">{label}</span>
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                    <button
                      type="button"
                      disabled={busy}
                      aria-pressed={isPinned}
                      aria-label={isPinned ? 'Unpin chat' : 'Pin chat'}
                      title={isPinned ? 'Unpin chat' : 'Pin chat'}
                      onClick={() => dbService.togglePinThread(id)}
                      className="rounded p-1 transition-colors hover:bg-[var(--studio-surface-3)] disabled:opacity-40"
                      style={{ color: isPinned ? 'var(--studio-accent)' : 'var(--studio-muted)' }}
                    >
                      <Pin className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label="Rename chat"
                      title="Rename chat"
                      onClick={() => {
                        setRenamingId(id);
                        setRenameDraft(label);
                      }}
                      className="rounded p-1 transition-colors hover:bg-[var(--studio-surface-3)] disabled:opacity-40"
                      style={{ color: 'var(--studio-muted)' }}
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label="Delete chat"
                      title="Delete chat"
                      onClick={() => {
                        if (renamingId === id) cancelRename();
                        dbService.deleteThread(id);
                      }}
                      className="rounded p-1 transition-colors hover:bg-[var(--studio-surface-3)] disabled:opacity-40"
                      style={{ color: 'var(--studio-muted)' }}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </aside>
      <div className="chat-main">
        <div className="chat-messages">
          {messages.length === 0 && !busy && (
            <div className="chat-empty">
              <h1>What can I help with?</h1>
              <div>{EXAMPLES.map(text => <button type="button" key={text} onClick={() => onExample(text)}>{text}</button>)}</div>
            </div>
          )}
          {messages.map((message, index) => {
            if (message.sender === 'user') {
              return <p key={message.id} className="chat-you">{message.content}</p>;
            }
            const hasReceipt = Boolean(message.taskReceipt && message.taskReceipt.steps.length > 0);
            const priorQuery = hasReceipt && (onRerun || onSaveRoutine) ? findPrecedingUserQuery(index) : null;
            return (
              <div key={message.id} className={'chat-reply' + (message.status === 'error' ? ' is-error' : '')}>
                <img src={import.meta.env.BASE_URL + 'companio-icon.svg'} alt="Companio" />
                <div className="min-w-0">
                  <MarkdownText content={message.content} />
                  {hasReceipt && message.taskReceipt && (
                    <ul className="chat-receipt">
                      {message.taskReceipt.steps.map((step, stepIndex) => (
                        <li key={stepIndex} data-outcome={step.outcome}><span>{step.description}</span><small>{OUTCOMES[step.outcome]}</small></li>
                      ))}
                    </ul>
                  )}
                  {priorQuery && (onRerun || onSaveRoutine) && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {onRerun && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onRerun(priorQuery)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors hover:bg-[var(--studio-surface-2)] disabled:opacity-40"
                          style={{
                            color: 'var(--studio-ink)',
                            border: '1px solid var(--studio-border-strong)'
                          }}
                        >
                          <RotateCcw className="h-3 w-3" />
                          Re-run
                        </button>
                      )}
                      {onSaveRoutine && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onSaveRoutine(priorQuery)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors hover:bg-[var(--studio-surface-2)] disabled:opacity-40"
                          style={{
                            color: 'var(--studio-ink)',
                            border: '1px solid var(--studio-border-strong)'
                          }}
                        >
                          <BookmarkPlus className="h-3 w-3" />
                          Save as routine
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {!answered && <div className="chat-live">{live}</div>}
          <div ref={endRef} />
        </div>
        <div className="chat-composer">{composer}</div>
      </div>
    </div>
  );
};
