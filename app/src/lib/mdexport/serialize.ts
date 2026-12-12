import yaml from "js-yaml";
import type { Block, Project, Slide, TableBlock } from "../../types";
import { parseDeckMarkdown } from "../mdimport/parse";

export interface SerializedMarkdown {
  markdown: string;
  imageSources: string[];
}

const TEXT_KINDS = ["definition", "theorem", "consensus", "group"];

function fail(message: string): never {
  throw new Error(message);
}

function assertSingleLine(value: string, label: string) {
  if (/[\r\n]/.test(value)) fail(`${label}不能包含换行`);
}

function assertVisible(value: string, label: string) {
  if (!value.trim()) fail(`${label}不能为空`);
}

function heading(value: string, label: string): string {
  assertSingleLine(value, label);
  assertVisible(value, label);
  if (value !== value.trim()) fail(`${label}的开头或结尾不能有空格`);
  return value;
}

function escapeAttr(value: string, label: string): string {
  assertSingleLine(value, label);
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function attr(key: string, value: string, label: string): string {
  return `${key}="${escapeAttr(value, label)}"`;
}

function numberText(value: number, label: string): string {
  if (!Number.isFinite(value)) fail(`${label}必须是有限数字`);
  return String(Number(value.toFixed(3)));
}

function commonAttrs(block: Block, slide: Slide): string[] {
  const attrs: string[] = [];
  if (slide.layout !== "full") attrs.push(`pane=${block.pane}`);
  if (block.centered) attrs.push("centered=true");
  if (typeof block.offsetX === "number" && block.offsetX !== 0) {
    attrs.push(`offsetX=${numberText(block.offsetX, "offsetX")}`);
  }
  if (typeof block.offsetY === "number" && block.offsetY !== 0) {
    attrs.push(`offsetY=${numberText(block.offsetY, "offsetY")}`);
  }
  return attrs;
}

function directive(kind: string, attrs: string[]): string {
  return attrs.length > 0 ? `::: ${kind} ${attrs.join(" ")}` : `::: ${kind}`;
}

function checkText(value: string, context: string) {
  if (/(?:https?:\/\/|ftp:\/\/|(?:^|[^A-Za-z0-9_])data:)/i.test(value)) {
    fail(`${context}包含链接或裸地址，Markdown 规范不允许`);
  }
  if (/\]\(/.test(value)) fail(`${context}包含 Markdown 链接`);
  if (/<\/?[A-Za-z][^>]*>/.test(value)) fail(`${context}包含 HTML 标签`);
}

function splitLines(value: string): string[] {
  return value.replace(/\r\n?/g, "\n").split("\n");
}

function lineWithCenter(text: string, center: boolean): string {
  if (/\{\.center\}\s*$/.test(text)) {
    fail("正文行以 {.center} 结尾，Markdown 无法区分文字和居中标记");
  }
  if (!center) return text;
  return text ? `${text} {.center}` : "{.center}";
}

function serializeTextBlock(block: Block & { kind: string }, slide: Slide): string[] {
  const attrs = commonAttrs(block as Block, slide);
  const label = "label" in block ? block.label : undefined;
  if (label) attrs.unshift(attr("label", label, "块标题"));
  const align = "align" in block ? block.align : undefined;
  if (align !== undefined) attrs.unshift(`align=${align}`);
  const body = "body" in block ? block.body : "";
  assertVisible(body, `《${slide.title}》的文本块正文`);
  checkText(body, `《${slide.title}》的文本块正文`);
  const bodyLines = splitLines(body);
  if (!bodyLines[0].trim() || !bodyLines[bodyLines.length - 1].trim()) {
    fail(`《${slide.title}》的文本块正文首尾不能有空行`);
  }
  for (const line of bodyLines) {
    const trimmed = line.trim();
    if (/^:::\s*$/.test(trimmed) || /^:::\s+/.test(trimmed)) {
      fail(`《${slide.title}》的文本块正文里有单独的 ::: 行`);
    }
    if (/^#{1,6}\s/.test(trimmed)) {
      fail(`《${slide.title}》的文本块正文里有 Markdown 标题行`);
    }
  }
  return [directive(block.kind, attrs), ...bodyLines, ":::", ""];
}

function serializeBulletsBlock(block: Block & { kind: "bullets" }, slide: Slide): string[] {
  const attrs = commonAttrs(block, slide);
  if (block.title) attrs.unshift(attr("title", block.title, "组标题"));
  const lines = [directive("bullets", attrs)];
  if (block.items.length === 0) fail(`《${slide.title}》的要点块没有要点`);
  block.items.forEach((item, itemIndex) => {
    const textLines = splitLines(item.text);
    if (!textLines[0]?.trim()) {
      fail(`《${slide.title}》第 ${itemIndex + 1} 条要点第一行不能为空`);
    }
    const aligns = item.aligns ?? [];
    textLines.forEach((text, lineIndex) => {
      checkText(text, `《${slide.title}》第 ${itemIndex + 1} 条要点`);
      const rendered = lineWithCenter(text, aligns[lineIndex] === "center");
      const dotMarker =
        lineIndex === 0 && item.showDot === false ? " {.nodot}" : "";
      lines.push(
        lineIndex === 0
          ? `- ${rendered}${dotMarker}`.trimEnd()
          : `  | ${rendered}`.trimEnd(),
      );
    });
    const noteAligns = item.noteAligns ?? [];
    item.notes.forEach((note, noteIndex) => {
      const noteLines = splitLines(note);
      if (!noteLines[0]?.trim()) {
        fail(
          `《${slide.title}》第 ${itemIndex + 1} 条要点的第 ${noteIndex + 1} 条辅助说明第一行不能为空`,
        );
      }
      noteLines.forEach((text, lineIndex) => {
        checkText(
          text,
          `《${slide.title}》第 ${itemIndex + 1} 条要点的辅助说明`,
        );
        const rendered = lineWithCenter(
          text,
          noteAligns[noteIndex]?.[lineIndex] === "center",
        );
        lines.push(
          lineIndex === 0
            ? `  - ${rendered}`.trimEnd()
            : `    | ${rendered}`.trimEnd(),
        );
      });
    });
  });
  lines.push(":::", "");
  return lines;
}

function serializeFigureBlock(
  block: Block & { kind: "figure" },
  slide: Slide,
  imageSources: string[],
): string[] {
  assertVisible(block.src, `《${slide.title}》的图片路径`);
  if (/[\\/]/.test(block.src) || block.src.includes("..")) {
    fail(`《${slide.title}》的图片路径必须是 assets 目录下的文件名`);
  }
  assertSingleLine(block.caption, `《${slide.title}》的图注`);
  checkText(block.caption, `《${slide.title}》的图注`);
  const attrs = [
    attr("src", `images/${block.src}`, "图片路径"),
    attr("caption", block.caption, "图注"),
  ];
  if (block.scale !== 1) attrs.push(`scale=${numberText(block.scale, "scale")}`);
  attrs.push(...commonAttrs(block, slide));
  if (!imageSources.includes(block.src)) imageSources.push(block.src);
  return [directive("figure", attrs), ":::", ""];
}

function escapeCell(value: string, context: string): string {
  assertSingleLine(value, context);
  return value.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
}

function separator(align: string): string {
  if (align === "left") return ":---";
  if (align === "right") return "---:";
  return ":---:";
}

function serializeTableBlock(block: TableBlock, slide: Slide): string[] {
  assertSingleLine(block.caption, `《${slide.title}》的表注`);
  checkText(block.caption, `《${slide.title}》的表注`);
  if (block.header.length === 0) fail(`《${slide.title}》的表格没有表头`);
  if (block.rows.length === 0) fail(`《${slide.title}》的表格没有数据行`);
  const aligns =
    block.aligns ?? block.header.map(() => "center" as const);
  if (aligns.length !== block.header.length) {
    fail(`《${slide.title}》的表格列对齐数量和列数不一致`);
  }
  const attrs = [attr("caption", block.caption, "表注")];
  if (block.placement !== "center") attrs.push(`placement=${block.placement}`);
  if (block.firstColumnHeader) attrs.push("firstColumnHeader=true");
  if (block.scale !== 1) attrs.push(`scale=${numberText(block.scale, "scale")}`);
  if (block.merges && block.merges.length > 0) {
    attrs.push(
      attr(
        "merges",
        block.merges
          .map(
            (merge) =>
              `${merge.row},${merge.column},${merge.rowSpan},${merge.colSpan}`,
          )
          .join(";"),
        "merges",
      ),
    );
  }
  if (block.colWidths && block.colWidths.length > 0) {
    attrs.push(
      attr(
        "colWidths",
        block.colWidths
          .map((width) => numberText(width, "colWidths"))
          .join(","),
        "colWidths",
      ),
    );
  }
  if (block.rowHeights && block.rowHeights.length > 0) {
    attrs.push(
      attr(
        "rowHeights",
        block.rowHeights
          .map((height) => numberText(height, "rowHeights"))
          .join(","),
        "rowHeights",
      ),
    );
  }
  if (block.rowSpacing !== undefined && block.rowSpacing !== 1) {
    attrs.push(`rowSpacing=${numberText(block.rowSpacing, "rowSpacing")}`);
  }
  attrs.push(...commonAttrs(block, slide));
  const lines = [directive("table", attrs)];
  lines.push(
    `| ${block.header
      .map((cell) => escapeCell(cell, `《${slide.title}》的表头`))
      .join(" | ")} |`,
  );
  lines.push(`| ${aligns.map(separator).join(" | ")} |`);
  for (const row of block.rows) {
    if (row.length !== block.header.length) {
      fail(`《${slide.title}》的表格有一行的列数和表头不一致`);
    }
    lines.push(
      `| ${row
        .map((cell) => escapeCell(cell, `《${slide.title}》的表格单元格`))
        .join(" | ")} |`,
    );
  }
  lines.push(":::", "");
  return lines;
}

function serializeCodeBlock(block: Block & { kind: "code" }, slide: Slide): string[] {
  assertVisible(block.code, `《${slide.title}》的代码块`);
  checkText(block.code, `《${slide.title}》的代码块`);
  const codeLines = splitLines(block.code);
  for (const line of codeLines) {
    if (/^:::\s*$/.test(line.trim())) {
      fail(`《${slide.title}》的代码块里有单独的 ::: 行`);
    }
  }
  const attrs: string[] = [];
  if (block.title) attrs.push(attr("title", block.title, "代码块标题"));
  attrs.push(...commonAttrs(block, slide));
  return [directive("code", attrs), ...codeLines, ":::", ""];
}

function serializeReferencesBlock(
  block: Block & { kind: "references" },
  slide: Slide,
): string[] {
  if (block.items.length === 0) fail(`《${slide.title}》的文献块没有文献`);
  const title = block.title ?? "";
  checkText(title, `《${slide.title}》的文献块标题`);
  const attrs: string[] = [attr("title", title, "文献块标题")];
  attrs.push(...commonAttrs(block, slide));
  const lines = [directive("references", attrs)];
  for (const item of block.items) {
    assertSingleLine(item, `《${slide.title}》的文献`);
    assertVisible(item, `《${slide.title}》的文献`);
    checkText(item, `《${slide.title}》的文献`);
    lines.push(`- ${item}`);
  }
  lines.push(":::", "");
  return lines;
}

function serializeFootnoteBlock(slide: Slide): string[] {
  const footnotes = slide.footnotes ?? [];
  if (footnotes.length === 0) return [];
  const lines = [directive("footnote", [])];
  for (const footnote of footnotes) {
    assertSingleLine(footnote, `《${slide.title}》的脚注`);
    assertVisible(footnote, `《${slide.title}》的脚注`);
    checkText(footnote, `《${slide.title}》的脚注`);
    lines.push(`- ${footnote}`);
  }
  lines.push(":::", "");
  return lines;
}

function serializeBlock(
  block: Block,
  slide: Slide,
  imageSources: string[],
): string[] {
  if (TEXT_KINDS.includes(block.kind)) {
    return serializeTextBlock(block, slide);
  }
  switch (block.kind) {
    case "bullets":
      return serializeBulletsBlock(block, slide);
    case "figure":
      return serializeFigureBlock(block, slide, imageSources);
    case "table":
      return serializeTableBlock(block, slide);
    case "code":
      return serializeCodeBlock(block, slide);
    case "references":
      return serializeReferencesBlock(block, slide);
    default:
      return [];
  }
}

export function serializeProjectMarkdown(project: Project): SerializedMarkdown {
  assertVisible(project.name, "项目名");
  assertVisible(project.cover.title, "封面标题");
  const presenters = project.cover.fields.filter(
    (field) => field.role === "presenter",
  );
  if (presenters.length !== 1) {
    fail("封面必须恰好有一个主讲人字段");
  }
  if (project.sections.length === 0) fail("项目至少需要一个章节");

  const imageSources: string[] = [];
  const frontmatter = {
    format: "xyj-deck/v1",
    project: {
      name: project.name,
      theme: project.theme,
      showDots: project.showDots,
    },
    cover: {
      title: project.cover.title,
      fields: project.cover.fields.map((field) => ({
        label: field.label,
        value: field.value,
        size: field.size,
        showLabel: field.showLabel,
        ...(field.role ? { role: field.role } : {}),
      })),
    },
    ...(project.ending?.title
      ? { ending: { title: project.ending.title } }
      : {}),
  };

  const lines: string[] = ["---"];
  lines.push(
    yaml
      .dump(frontmatter, { lineWidth: 120, noRefs: true })
      .trimEnd(),
  );
  lines.push("---", "");

  for (const section of project.sections) {
    lines.push(`# ${heading(section.title, "章节标题")}`, "");
    if (section.slides.length === 0) {
      fail(`章节《${section.title}》没有页面`);
    }
    for (const slide of section.slides) {
      const title = heading(slide.title, "页面标题");
      if (/\{layout=(?:full|rows|cols|grid)\}\s*$/.test(title)) {
        fail(`页面标题《${title}》以 {layout=...} 结尾，Markdown 无法区分标题和版面标记`);
      }
      if (slide.blocks.length === 0 && (slide.footnotes?.length ?? 0) === 0) {
        fail(`页面《${title}》没有内容块`);
      }
      lines.push(`## ${title} {layout=${slide.layout}}`, "");
      for (const block of slide.blocks) {
        lines.push(...serializeBlock(block, slide, imageSources));
      }
      lines.push(...serializeFootnoteBlock(slide));
    }
  }

  const markdown = `${lines.join("\n").trimEnd()}\n`;
  try {
    parseDeckMarkdown(markdown);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`导出的 Markdown 未通过复检。${message}`);
  }
  return { markdown, imageSources };
}
