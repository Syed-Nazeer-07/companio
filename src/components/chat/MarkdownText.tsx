import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

export type MarkdownInlineToken =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'italic'; value: string }
  | { type: 'link'; label: string; href: string };

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'code'; language: string; code: string };

export function isSafeHttpUrl(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

export function parseMarkdownBlocks(text: string): MarkdownBlock[] {
  if (typeof text !== 'string' || !text) return [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fenceMatch = line.match(/^```([\w.+#-]*)\s*$/);
    if (fenceMatch) {
      const language = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing fence
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Heading (# through ###)
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3;
      blocks.push({ type: 'heading', level, text: headingMatch[2].trim() });
      i++;
      continue;
    }

    // Unordered list (- or *)
    const unorderedMatch = line.match(/^\s*[-*]\s+(.+)$/);
    if (unorderedMatch) {
      const items: string[] = [];
      while (i < lines.length) {
        const match = lines[i].match(/^\s*[-*]\s+(.+)$/);
        if (!match) break;
        items.push(match[1]);
        i++;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    // Ordered list (1. item)
    const orderedMatch = line.match(/^\s*\d+\.\s+(.+)$/);
    if (orderedMatch) {
      const items: string[] = [];
      while (i < lines.length) {
        const match = lines[i].match(/^\s*\d+\.\s+(.+)$/);
        if (!match) break;
        items.push(match[1]);
        i++;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    // Paragraph (stop before another block construct)
    const paragraphLines: string[] = [];
    while (i < lines.length) {
      const current = lines[i];
      if (
        !current.trim() ||
        /^```([\w.+#-]*)\s*$/.test(current) ||
        /^(#{1,3})\s+(.+)$/.test(current) ||
        /^\s*[-*]\s+(.+)$/.test(current) ||
        /^\s*\d+\.\s+(.+)$/.test(current)
      ) {
        break;
      }
      paragraphLines.push(current);
      i++;
    }
    if (paragraphLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paragraphLines.join('\n') });
    }
  }

  return blocks;
}

export function parseInlineTokens(text: string): MarkdownInlineToken[] {
  if (typeof text !== 'string' || !text) return [];
  const tokens: MarkdownInlineToken[] = [];
  let plain = '';
  let i = 0;

  const flushPlain = () => {
    if (plain) {
      tokens.push({ type: 'text', value: plain });
      plain = '';
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // Inline code `...`
    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        flushPlain();
        tokens.push({ type: 'code', value: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Bold **...**
    if (ch === '*' && text[i + 1] === '*') {
      const end = text.indexOf('**', i + 2);
      if (end > i + 2) {
        const inner = text.slice(i + 2, end);
        if (inner.trim().length > 0 && inner[0] !== ' ' && inner[inner.length - 1] !== ' ' && !inner.includes('\n')) {
          flushPlain();
          tokens.push({ type: 'bold', value: inner });
          i = end + 2;
          continue;
        }
      }
    }

    // Italic *...*
    if (ch === '*' && text[i + 1] !== '*') {
      const end = text.indexOf('*', i + 1);
      if (end > i + 1) {
        const inner = text.slice(i + 1, end);
        if (inner.trim().length > 0 && inner[0] !== ' ' && inner[inner.length - 1] !== ' ' && !inner.includes('\n')) {
          flushPlain();
          tokens.push({ type: 'italic', value: inner });
          i = end + 1;
          continue;
        }
      }
    }

    // Markdown link [label](url) with balanced parenthesis support so
    // unsafe links like [x](javascript:alert(1)) are still caught and neutralized.
    if (ch === '[') {
      const closeBracket = text.indexOf(']', i + 1);
      if (closeBracket > i + 1 && text[closeBracket + 1] === '(') {
        const label = text.slice(i + 1, closeBracket);
        if (!label.includes('\n') && !label.includes('[')) {
          let depth = 1;
          let j = closeBracket + 2;
          while (j < text.length && depth > 0 && text[j] !== '\n') {
            if (text[j] === '(') depth++;
            else if (text[j] === ')') depth--;
            j++;
          }
          if (depth === 0) {
            const rawHref = text.slice(closeBracket + 2, j - 1);
            const safeHref = isSafeHttpUrl(rawHref);
            flushPlain();
            if (safeHref) {
              tokens.push({ type: 'link', label, href: safeHref });
            } else {
              // Reject javascript: and non-http(s) links as plain text.
              tokens.push({ type: 'text', value: label });
            }
            i = j;
            continue;
          }
        }
      }
    }

    // Bare http:// or https:// URL
    if (ch === 'h' && (text.startsWith('https://', i) || text.startsWith('http://', i))) {
      const prev = i > 0 ? text[i - 1] : '';
      if (!prev || /[\s(]/.test(prev)) {
        let j = i;
        while (j < text.length && !/[\s<>\]"]/.test(text[j])) j++;
        let candidate = text.slice(i, j);
        while (candidate.length > 0 && /[.,;:!?)]$/.test(candidate)) {
          candidate = candidate.slice(0, -1);
          j--;
        }
        const safeHref = isSafeHttpUrl(candidate);
        if (safeHref) {
          flushPlain();
          tokens.push({ type: 'link', label: candidate, href: safeHref });
          i = j;
          continue;
        }
      }
    }

    plain += ch;
    i++;
  }

  flushPlain();
  return tokens;
}

const renderInline = (text: string, keyPrefix: string): React.ReactNode[] =>
  parseInlineTokens(text).map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (token.type) {
      case 'code':
        return (
          <code
            key={key}
            className="rounded px-1 py-0.5 font-mono text-[0.88em]"
            style={{
              background: 'var(--studio-surface-2)',
              border: '1px solid var(--studio-border)'
            }}
          >
            {token.value}
          </code>
        );
      case 'bold':
        return <strong key={key} className="font-semibold">{token.value}</strong>;
      case 'italic':
        return <em key={key} className="italic">{token.value}</em>;
      case 'link':
        return (
          <a
            key={key}
            href={token.href}
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-current/50 underline-offset-2 hover:decoration-current"
            style={{ color: 'var(--studio-ink)' }}
          >
            {token.label}
          </a>
        );
      default:
        return <React.Fragment key={key}>{token.value}</React.Fragment>;
    }
  });

const CodeBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
        setCopied(true);
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopied(false), 1600);
      }
    } catch {
      // Clipboard may be unavailable in restricted contexts; fail silently.
    }
  };

  return (
    <div
      className="my-2 overflow-hidden rounded-lg text-[12.5px]"
      style={{
        background: 'var(--studio-surface-2)',
        border: '1px solid var(--studio-border-strong)'
      }}
    >
      <div
        className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px]"
        style={{
          color: 'var(--studio-muted)',
          borderBottom: '1px solid var(--studio-border)'
        }}
      >
        <span className="font-mono">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={copied ? 'Copied code' : 'Copy code'}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition-colors hover:opacity-100"
          style={{
            color: copied ? 'var(--studio-success)' : 'var(--studio-ink)',
            background: 'var(--studio-surface)'
          }}
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12.5px] leading-relaxed" style={{ color: 'var(--studio-ink)' }}>
        <code>{code}</code>
      </pre>
    </div>
  );
};

export interface MarkdownTextProps {
  content: string;
  className?: string;
}

export const MarkdownText: React.FC<MarkdownTextProps> = ({ content, className }) => {
  const blocks = parseMarkdownBlocks(content);
  if (blocks.length === 0) return null;

  return (
    <div className={className ? `space-y-2 ${className}` : 'space-y-2'}>
      {blocks.map((block, index) => {
        const key = `b-${index}`;
        if (block.type === 'code') {
          return <CodeBlock key={key} language={block.language} code={block.code} />;
        }
        if (block.type === 'heading') {
          const text = renderInline(block.text, key);
          if (block.level === 1) {
            return <h1 key={key} className="text-[1.18em] font-bold tracking-tight">{text}</h1>;
          }
          if (block.level === 2) {
            return <h2 key={key} className="text-[1.08em] font-bold tracking-tight">{text}</h2>;
          }
          return <h3 key={key} className="text-[1em] font-semibold">{text}</h3>;
        }
        if (block.type === 'list') {
          const ListTag = block.ordered ? 'ol' : 'ul';
          const listClass = block.ordered ? 'list-decimal space-y-1 pl-5' : 'list-disc space-y-1 pl-5';
          return (
            <ListTag key={key} className={listClass}>
              {block.items.map((item, itemIdx) => (
                <li key={`${key}-i-${itemIdx}`} style={{ overflowWrap: 'anywhere' }}>
                  {renderInline(item, `${key}-i-${itemIdx}`)}
                </li>
              ))}
            </ListTag>
          );
        }
        return <p key={key}>{renderInline(block.text, key)}</p>;
      })}
    </div>
  );
};
