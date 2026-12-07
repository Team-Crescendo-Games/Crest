"use client";

import React, { useState, lazy, Suspense } from "react";

const ReactMarkdown = lazy(() => import("react-markdown"));

export const URL_RE = /(https?:\/\/[^\s<]+|www\.[^\s<]+)/g;

export function linkifyChildren(children: React.ReactNode): React.ReactNode {
  return Array.isArray(children)
    ? children.map((child, i) => <React.Fragment key={i}>{linkifyNode(child)}</React.Fragment>)
    : linkifyNode(children);
}

export function linkifyNode(node: React.ReactNode): React.ReactNode {
  if (typeof node !== "string") return node;
  const parts = node.split(URL_RE);
  if (parts.length === 1) return node;
  return parts.map((part, i) =>
    URL_RE.test(part) ? (
      <a
        key={i}
        href={part.startsWith("http") ? part : `https://${part}`}
        target="_blank"
        rel="noopener noreferrer"
        className="text-accent underline underline-offset-2 hover:text-accent-emphasis"
      >
        {part}
      </a>
    ) : (
      <span key={i}>{part}</span>
    ),
  );
}

function resizeToContent(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

export function DescriptionField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <textarea
        ref={(el) => {
          resizeToContent(el);
          if (el && document.activeElement !== el) {
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
          }
        }}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          resizeToContent(e.currentTarget);
        }}
        onBlur={() => setEditing(false)}
        rows={3}
        placeholder="Add description..."
        className="block min-h-24 w-full resize-none overflow-hidden bg-transparent font-mono text-sm leading-relaxed text-fg-primary placeholder-fg-muted outline-none"
      />
    );
  }

  return (
    <div
      role="textbox"
      tabIndex={0}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("a")) setEditing(true);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target === e.currentTarget) {
          e.preventDefault();
          setEditing(true);
        }
      }}
      className="prose-description min-h-24 cursor-text wrap-break-word font-mono text-sm leading-relaxed text-fg-primary outline-none"
    >
      {value ? (
        <Suspense fallback={<div className="animate-pulse text-sm text-fg-muted">Loading…</div>}>
          <ReactMarkdown
            components={{
              a: ({ href, children }) => (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent underline underline-offset-2 hover:text-accent-emphasis"
                >
                  {children}
                </a>
              ),
              p: ({ children }) => <p>{linkifyChildren(children)}</p>,
              li: ({ children }) => <li>{linkifyChildren(children)}</li>,
            }}
          >
            {value}
          </ReactMarkdown>
        </Suspense>
      ) : (
        <span className="text-fg-muted">Add description...</span>
      )}
    </div>
  );
}
