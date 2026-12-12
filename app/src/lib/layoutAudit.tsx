import { createRoot } from "react-dom/client";
import type { Block, Project, Section, Slide } from "../types";
import { blockKindLabel } from "../types";
import { paneLabel } from "./layout";
import { SlidePreview } from "../components/SlidePreview";

export interface LayoutIssue {
  slideId: string;
  slideTitle: string;
  sectionTitle: string;
  pane: number | null;
  blockId: string | null;
  message: string;
}

interface AuditPage {
  section: Section;
  slide: Slide;
  page: number;
}

function contentPages(project: Project): AuditPage[] {
  let page = 0;
  const pages: AuditPage[] = [];
  for (const section of project.sections) {
    for (const slide of section.slides) {
      page += 1;
      pages.push({ section, slide, page });
    }
  }
  return pages;
}

function blockKind(blockId: string, slide: Slide): string {
  const block = slide.blocks.find((item) => item.id === blockId) as Block | undefined;
  return block ? blockKindLabel[block.kind] : "内容块";
}

function waitForImages(root: HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll("img"));
  return Promise.all(
    images.map(
      (image) =>
        new Promise<void>((resolve) => {
          if (image.complete) {
            resolve();
            return;
          }
          const done = () => resolve();
          image.addEventListener("load", done, { once: true });
          image.addEventListener("error", done, { once: true });
        }),
    ),
  ).then(() => undefined);
}

function outside(
  rect: DOMRect,
  bounds: DOMRect,
  sides: Array<"top" | "right" | "bottom" | "left">,
): boolean {
  const tolerance = 1.5;
  return sides.some((side) => {
    if (side === "top") return rect.top < bounds.top - tolerance;
    if (side === "bottom") return rect.bottom > bounds.bottom + tolerance;
    if (side === "left") return rect.left < bounds.left - tolerance;
    return rect.right > bounds.right + tolerance;
  });
}

export async function auditWebLayout(
  project: Project,
  assetUrls: Map<string, string>,
): Promise<LayoutIssue[]> {
  const pages = contentPages(project);
  if (pages.length === 0) return [];
  const stage = document.createElement("div");
  stage.setAttribute("data-xyj-audit", "true");
  stage.style.cssText =
    "position:fixed;left:-20000px;top:0;width:1280px;visibility:hidden;pointer-events:none;z-index:-1;";
  document.body.appendChild(stage);
  const root = createRoot(stage);
  const total = pages.length;

  try {
    root.render(
      <div>
        {pages.map(({ section, slide, page }) => (
          <div
            key={slide.id}
            data-audit-slide={slide.id}
            data-audit-section={section.id}
            style={{ position: "relative", width: 1280, height: 720 }}
          >
            <SlidePreview
              project={project}
              pageKind="content"
              slide={slide}
              page={page}
              total={total}
              assetUrls={assetUrls}
            />
          </div>
        ))}
      </div>,
    );
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    await document.fonts.ready;
    await waitForImages(stage);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );

    const issues: LayoutIssue[] = [];
    const seen = new Set<string>();
    const add = (
      slide: Slide,
      section: Section,
      pane: number | null,
      blockId: string | null,
      message: string,
    ) => {
      const key = `${slide.id}:${pane ?? "full"}:${blockId ?? ""}:${message}`;
      if (seen.has(key)) return;
      seen.add(key);
      issues.push({
        slideId: slide.id,
        slideTitle: slide.title,
        sectionTitle: section.title,
        pane,
        blockId,
        message,
      });
    };

    for (const { section, slide } of pages) {
      const pageEl = stage.querySelector<HTMLElement>(
        `[data-audit-slide="${CSS.escape(slide.id)}"]`,
      );
      if (!pageEl) continue;
      const content = pageEl.querySelector<HTMLElement>(".slide-content");
      if (!content) continue;
      const contentRect = content.getBoundingClientRect();

      const innerSelector =
        ".slide-table, .slide-table-caption, .slide-figure, .slide-code-pre, .slide-references, .slide-bullets, .slide-block";

      const inspectBounds = (
        root: HTMLElement,
        bounds: DOMRect,
        paneIndex: number | null,
        prefix: string,
      ) => {
        for (const blockEl of Array.from(
          root.querySelectorAll<HTMLElement>("[data-block-id]"),
        )) {
          const blockId = blockEl.dataset.blockId ?? null;
          const kind = blockKind(blockId ?? "", slide);
          if (
            outside(blockEl.getBoundingClientRect(), bounds, [
              "left",
              "right",
              "top",
              "bottom",
            ])
          ) {
            add(slide, section, paneIndex, blockId, `${prefix}${kind}超出版面`);
          }
          for (const inner of Array.from(
            blockEl.querySelectorAll<HTMLElement>(innerSelector),
          )) {
            if (
              outside(inner.getBoundingClientRect(), bounds, [
                "left",
                "right",
                "top",
                "bottom",
              ])
            ) {
              add(
                slide,
                section,
                paneIndex,
                blockId,
                `${prefix}${kind}超出版面`,
              );
            }
          }
        }
        for (const image of Array.from(root.querySelectorAll("img"))) {
          if (image.complete && image.naturalWidth === 0) {
            add(
              slide,
              section,
              paneIndex,
              null,
              paneIndex === null
                ? "图片无法加载"
                : `${prefix}有图片无法加载`,
            );
          }
        }
      };

      if (slide.layout === "full") {
        inspectBounds(content, contentRect, null, "");
        continue;
      }

      const paneElements = Array.from(
        pageEl.querySelectorAll<HTMLElement>(".slide-pane"),
      );
      paneElements.forEach((paneEl, paneIndex) => {
        inspectBounds(
          paneEl,
          paneEl.getBoundingClientRect(),
          paneIndex,
          `${paneLabel(slide.layout, paneIndex)}版面的`,
        );
      });
    }

    return issues;
  } finally {
    root.unmount();
    stage.remove();
  }
}
