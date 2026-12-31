import { sourceUrls } from "../content/sources.ts";
import type { Block, Section, Source, Table } from "../content/types.ts";
import { escapeHtml as escape } from "./escape.ts";

const paragraph = (text: string) => `    <p>${escape(text)}</p>`;

function list(tag: "ol" | "ul", items: readonly string[]): string {
  return `    <${tag}>\n${items.map((item) => `      <li>${escape(item)}</li>`).join("\n")}\n    </${tag}>`;
}

function table({ caption, head, rows }: Table): string {
  const headings = head.map((cell) => `<th scope="col">${escape(cell)}</th>`).join("");
  const body = rows.map(([name, ...cells]) =>
    `        <tr><th scope="row">${escape(name)}</th>${cells.map((cell) => `<td>${escape(cell)}</td>`).join("")}</tr>`);
  return `    <table>
      <caption>${escape(caption)}</caption>
      <thead><tr>${headings}</tr></thead>
      <tbody>
${body.join("\n")}
      </tbody>
    </table>`;
}

function block(value: Block): string {
  if (typeof value === "string") return paragraph(value);
  if ("list" in value) return list("ul", value.list);
  if ("steps" in value) return list("ol", value.steps);
  return table(value.table);
}

export function renderHeader(title: string, lead: string): string {
  return `    <h1>${escape(title)}</h1>\n    <p class="page-lead">${escape(lead)}</p>`;
}

export function renderSections(sections: readonly Section[]): string {
  return sections.map(({ heading, blocks }) =>
    [`    <h2>${escape(heading)}</h2>`, ...blocks.map(block)].join("\n")).join("\n");
}

export function renderSources(sources: readonly Source[], details: Partial<Record<Source["id"], readonly string[]>> = {}): string {
  const items = sources.map(({ id, name, use }) => {
    const notes = [...(use ? [use] : []), ...(details[id] ?? [])].map((text) => `<p>${escape(text)}</p>`).join("");
    return `      <li><a href="${escape(sourceUrls[id])}">${escape(name)}</a>${notes}</li>`;
  });
  return `    <ul class="source-list">\n${items.join("\n")}\n    </ul>`;
}
