import { useMemo, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";

interface MarkdownProps {
  text: string;
  className?: string;
  headingIcons?: Record<string, ReactNode>;
}

function openExternal(url: string) {
  if (!/^https?:\/\//i.test(url)) return;
  if ("__TAURI_INTERNALS__" in window) {
    void invoke("open_url", { url }).catch(() => undefined);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function isBlockStart(line: string) {
  const trimmed = line.trim();
  return (
    /^#{1,4}\s/.test(line) ||
    /^[-*]\s+/.test(line) ||
    /^\d+\.\s+/.test(line) ||
    trimmed.startsWith("```") ||
    trimmed.startsWith(">") ||
    /^(-{3,}|\*{3,})$/.test(trimmed)
  );
}

function inline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;
  let last = 0;
  let match: RegExpExecArray | null = null;
  let index = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    const key = `${keyPrefix}-${index}`;
    index += 1;

    if (token.startsWith("**")) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("`")) {
      nodes.push(
        <code className="md-inline-code" key={key}>
          {token.slice(1, -1)}
        </code>
      );
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (link && /^https?:\/\//i.test(link[2])) {
        nodes.push(
          <a
            key={key}
            href={link[2]}
            onClick={(event) => {
              event.preventDefault();
              openExternal(link[2]);
            }}
          >
            {link[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    }

    last = pattern.lastIndex;
  }

  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function parseBlocks(source: string, headingIcons?: Record<string, ReactNode>): ReactNode[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;
  let key = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (!line.trim()) {
      index += 1;
      continue;
    }

    if (line.trim().startsWith("```")) {
      const language = line.trim().slice(3).trim();
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith("```")) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1;
      blocks.push(
        <pre className="md-code" data-language={language || undefined} key={`code-${key++}`}>
          <code>{code.join("\n")}</code>
        </pre>
      );
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const Heading = (level === 1 ? "h2" : level === 2 ? "h3" : level === 3 ? "h4" : "h5") as
        | "h2"
        | "h3"
        | "h4"
        | "h5";
      const icon = headingIcons?.[heading[2].trim()];
      blocks.push(
        <Heading className="md-heading" key={`heading-${key++}`}>
          {icon ? <span className="md-heading-icon">{icon}</span> : null}
          {inline(heading[2], `heading-${key}`)}
        </Heading>
      );
      index += 1;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^>\s?/.test(lines[index])) {
        quote.push(lines[index].replace(/^>\s?/, ""));
        index += 1;
      }
      blocks.push(
        <blockquote className="md-quote" key={`quote-${key++}`}>
          {inline(quote.join(" "), `quote-${key}`)}
        </blockquote>
      );
      continue;
    }

    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      blocks.push(<hr className="md-divider" key={`divider-${key++}`} />);
      index += 1;
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^[-*]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^[-*]\s+/, ""));
        index += 1;
      }
      blocks.push(
        <ul className="md-list" key={`ul-${key++}`}>
          {items.map((item, itemIndex) => (
            <li key={`${itemIndex}-${item.slice(0, 12)}`}>
              {inline(item, `ul-${key}-${itemIndex}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^\d+\.\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\d+\.\s+/, ""));
        index += 1;
      }
      blocks.push(
        <ol className="md-list" key={`ol-${key++}`}>
          {items.map((item, itemIndex) => (
            <li key={`${itemIndex}-${item.slice(0, 12)}`}>
              {inline(item, `ol-${key}-${itemIndex}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    blocks.push(
      <p className="md-paragraph" key={`p-${key++}`}>
        {inline(paragraph.join(" "), `p-${key}`)}
      </p>
    );
  }

  return blocks;
}

export function Markdown({ text, className, headingIcons }: MarkdownProps) {
  const blocks = useMemo(() => parseBlocks(text || "", headingIcons), [text, headingIcons]);
  return <div className={`md${className ? ` ${className}` : ""}`}>{blocks}</div>;
}
