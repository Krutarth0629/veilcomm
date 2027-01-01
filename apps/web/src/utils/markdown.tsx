import React, { useState } from 'react';

const KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'import', 'export', 'from',
  'async', 'await', 'if', 'else', 'for', 'while', 'try', 'catch', 'throw',
  'class', 'interface', 'type', 'extends', 'new', 'true', 'false', 'null',
  'undefined', 'def', 'fn', 'pub', 'impl', 'struct', 'enum', 'match', 'use',
]);

function highlightCodeLine(line: string, keyPrefix: string): React.ReactNode {
  // Lightweight pure-React tokenizer (zero dangerouslySetInnerHTML, XSS-proof)
  const parts: React.ReactNode[] = [];
  const regex = /(\/\/.*$|#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    let cls = 'text-slate-200';
    if (token.startsWith('//') || token.startsWith('#')) {
      cls = 'text-slate-500 italic';
    } else if (
      token.startsWith('"') ||
      token.startsWith("'") ||
      token.startsWith('`')
    ) {
      cls = 'text-emerald-300';
    } else if (/^\d/.test(token)) {
      cls = 'text-amber-300';
    } else if (KEYWORDS.has(token)) {
      cls = 'text-violet-300 font-medium';
    }
    parts.push(
      <span key={`${keyPrefix}-${idx++}`} className={cls}>
        {token}
      </span>,
    );
    lastIndex = match.index + token.length;
  }
  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }
  return parts;
}

const SpoilerText: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [revealed, setRevealed] = useState(false);
  return (
    <button
      type="button"
      onClick={() => setRevealed((r) => !r)}
      title={revealed ? 'Hide spoiler' : 'Reveal spoiler'}
      className={`spoiler-chip inline rounded px-1.5 py-0.5 text-left align-baseline cursor-pointer ${
        revealed
          ? 'bg-slate-700/60 text-slate-100'
          : 'bg-slate-600/80 text-transparent blur-[5px] hover:bg-slate-500/80'
      }`}
    >
      {children}
    </button>
  );
};

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Order: ||spoiler||, `code`, **bold**, *italic*, ~~strike~~, URLs
  const pattern =
    /(\|\|[^|]+\|\||`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|https?:\/\/[^\s<]+)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let i = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(text.slice(last, match.index));
    }
    const tok = match[0];
    const k = `${keyPrefix}-${i++}`;
    if (tok.startsWith('||') && tok.endsWith('||')) {
      nodes.push(<SpoilerText key={k}>{tok.slice(2, -2)}</SpoilerText>);
    } else if (tok.startsWith('`') && tok.endsWith('`')) {
      nodes.push(
        <code
          key={k}
          className="rounded bg-black/40 border border-white/10 px-1.5 py-0.5 font-mono text-[0.85em] text-cyan-200"
        >
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (tok.startsWith('**') && tok.endsWith('**')) {
      nodes.push(
        <strong key={k} className="font-semibold text-white">
          {tok.slice(2, -2)}
        </strong>,
      );
    } else if (tok.startsWith('~~') && tok.endsWith('~~')) {
      nodes.push(
        <del key={k} className="text-slate-400 line-through">
          {tok.slice(2, -2)}
        </del>,
      );
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      nodes.push(
        <em key={k} className="italic text-slate-200">
          {tok.slice(1, -1)}
        </em>,
      );
    } else if (tok.startsWith('http://') || tok.startsWith('https://')) {
      nodes.push(
        <a
          key={k}
          href={tok}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="text-cyan-300 underline decoration-cyan-500/50 hover:text-cyan-200 break-all"
        >
          {tok}
        </a>,
      );
    }
    last = match.index + tok.length;
  }
  if (last < text.length) {
    nodes.push(text.slice(last));
  }
  return nodes;
}

export const RichMessageText: React.FC<{ text: string }> = ({ text }) => {
  if (!text) return null;
  const blocks: React.ReactNode[] = [];
  const fenceRegex = /```([\w-]*)\n?([\s\S]*?)```/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = fenceRegex.exec(text)) !== null) {
    if (match.index > last) {
      const segment = text.slice(last, match.index);
      blocks.push(
        <span key={`txt-${idx++}`} className="whitespace-pre-wrap break-words">
          {renderInline(segment, `in-${idx}`)}
        </span>,
      );
    }
    const lang = match[1] || 'code';
    const body = (match[2] ?? '').replace(/\n$/, '');
    blocks.push(
      <div
        key={`code-${idx++}`}
        className="my-1.5 overflow-x-auto rounded-lg border border-white/10 bg-[#07090f]"
      >
        <div className="flex items-center justify-between border-b border-white/5 px-3 py-1 text-[10px] uppercase tracking-wider text-slate-400">
          <span>{lang}</span>
        </div>
        <pre className="p-3 font-mono text-xs leading-relaxed text-slate-200">
          {body.split('\n').map((line, li) => (
            <div key={li}>{highlightCodeLine(line, `cl-${idx}-${li}`)}</div>
          ))}
        </pre>
      </div>,
    );
    last = match.index + match[0].length;
  }

  if (last < text.length) {
    blocks.push(
      <span key={`tail-${idx}`} className="whitespace-pre-wrap break-words">
        {renderInline(text.slice(last), `tail-in-${idx}`)}
      </span>,
    );
  }

  return <div className="text-[14px] leading-relaxed text-slate-100">{blocks}</div>;
};
