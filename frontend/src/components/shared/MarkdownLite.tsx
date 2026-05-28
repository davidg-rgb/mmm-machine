import { Fragment, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Render **bold** segments inside a line as <strong>, everything else as text.
 * No HTML is interpreted, so this is safe even for untrusted input.
 */
function renderInline(text: string): ReactNode[] {
  return text
    .split(/(\*\*[^*]+\*\*)/g)
    .filter((part) => part !== "")
    .map((part, i) => {
      const bold = /^\*\*([^*]+)\*\*$/.exec(part);
      if (bold) {
        return (
          <strong key={i} className="font-semibold text-gray-900">
            {bold[1]}
          </strong>
        );
      }
      return <Fragment key={i}>{part}</Fragment>;
    });
}

interface MarkdownLiteProps {
  content: string;
  className?: string;
}

/**
 * Minimal, dependency-free Markdown renderer for the server-generated summary.
 * Supports the subset the summary actually uses: `##`/`###` headings,
 * `-`/`*` bullet lists, `1.` numbered lists, **bold**, and paragraphs.
 *
 * This exists because the summary is authored in Markdown; rendering it as a
 * single text node showed literal `##`/`**` to users.
 */
export function MarkdownLite({ content, className }: MarkdownLiteProps) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let para: string[] = [];
  let ul: string[] = [];
  let ol: string[] = [];
  let key = 0;

  const flushPara = () => {
    if (para.length) {
      blocks.push(
        <p key={key++} className="text-sm leading-relaxed text-gray-600">
          {renderInline(para.join(" "))}
        </p>,
      );
      para = [];
    }
  };
  const flushUl = () => {
    if (ul.length) {
      const items = ul;
      blocks.push(
        <ul key={key++} className="list-disc space-y-1 pl-5 text-sm text-gray-600">
          {items.map((item, i) => (
            <li key={i}>{renderInline(item)}</li>
          ))}
        </ul>,
      );
      ul = [];
    }
  };
  const flushOl = () => {
    if (ol.length) {
      const items = ol;
      blocks.push(
        <ol key={key++} className="list-decimal space-y-1 pl-5 text-sm text-gray-600">
          {items.map((item, i) => (
            <li key={i}>{renderInline(item)}</li>
          ))}
        </ol>,
      );
      ol = [];
    }
  };
  const flushAll = () => {
    flushPara();
    flushUl();
    flushOl();
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line.trim() === "") {
      flushAll();
      continue;
    }
    if (line.startsWith("### ")) {
      flushAll();
      blocks.push(
        <h3 key={key++} className="mt-2 text-sm font-semibold text-gray-800">
          {renderInline(line.slice(4))}
        </h3>,
      );
      continue;
    }
    if (line.startsWith("## ")) {
      flushAll();
      blocks.push(
        <h2 key={key++} className="mt-1 text-base font-semibold text-gray-900">
          {renderInline(line.slice(3))}
        </h2>,
      );
      continue;
    }
    if (line.startsWith("# ")) {
      flushAll();
      blocks.push(
        <h2 key={key++} className="mt-1 text-base font-semibold text-gray-900">
          {renderInline(line.slice(2))}
        </h2>,
      );
      continue;
    }
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      flushPara();
      flushOl();
      ul.push(bullet[1] ?? "");
      continue;
    }
    const numbered = /^\d+\.\s+(.*)$/.exec(line);
    if (numbered) {
      flushPara();
      flushUl();
      ol.push(numbered[1] ?? "");
      continue;
    }
    flushUl();
    flushOl();
    para.push(line.trim());
  }
  flushAll();

  return <div className={cn("space-y-2", className)}>{blocks}</div>;
}
