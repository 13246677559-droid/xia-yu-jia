import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import type { Block, Slide } from "../types";
import { blockKindLabel } from "../types";
import { paneBlocks, paneLabel } from "../lib/layout";
import { plainText } from "../lib/text";
import { Icon } from "./Icons";

interface PageBlocksPanelProps {
  slide: Slide;
  assetUrls: Map<string, string>;
  onMoveBlock: (blockId: string, pane: number, index: number) => void;
}

interface PanelDrop {
  pane: number;
  index: number;
}

interface PanelDragRef {
  blockId: string;
  pane: number;
  index: number;
  pointerId: number;
  startX: number;
  startY: number;
  pointerX: number;
  pointerY: number;
  active: boolean;
  needsHitTest: boolean;
  width: number;
  grabY: number;
}

interface PanelDragState {
  blockId: string;
  block: Block;
  width: number;
  x: number;
  y: number;
  grabY: number;
  active: boolean;
}

function sameDrop(left: PanelDrop | null, right: PanelDrop | null): boolean {
  if (!left || !right) return left === right;
  return left.pane === right.pane && left.index === right.index;
}

function scrollVelocity(
  pointerY: number,
  top: number,
  bottom: number,
  edge = 40,
  max = 14,
): number {
  if (pointerY < top + edge) {
    const ratio = Math.min(1, Math.max(0, (top + edge - pointerY) / edge));
    return -max * ratio;
  }
  if (pointerY > bottom - edge) {
    const ratio = Math.min(1, Math.max(0, (pointerY - (bottom - edge)) / edge));
    return max * ratio;
  }
  return 0;
}

function blockSummary(block: Block): string {
  if (block.kind === "bullets") {
    return (
      plainText(block.title ?? "") ||
      plainText(block.items[0]?.text ?? "") ||
      "空要点"
    );
  }
  if (block.kind === "figure") {
    return plainText(block.caption) || "无图注";
  }
  if (block.kind === "table") {
    return plainText(block.caption) || "无表注";
  }
  if (block.kind === "code") {
    return (
      block.code.split("\n").find((line) => line.trim().length > 0) ||
      "空代码"
    );
  }
  if (block.kind === "references") {
    const first = block.items.find(
      (item) => plainText(item).trim().length > 0,
    );
    return first ? plainText(first) : "空文献";
  }
  return plainText(block.body) || "空内容";
}

function BlockThumb({
  block,
  assetUrls,
}: {
  block: Block;
  assetUrls: Map<string, string>;
}) {
  if (block.kind === "figure") {
    return (
      <div className="page-block-thumb is-figure">
        {block.src ? (
          <img src={assetUrls.get(block.src) ?? block.src} alt="" />
        ) : (
          <Icon name="image" size={16} />
        )}
      </div>
    );
  }
  if (block.kind === "table") {
    const header = block.header.length > 0 ? block.header : block.rows[0] ?? [];
    const rows =
      block.header.length > 0 ? block.rows.slice(0, 1) : block.rows.slice(1, 2);
    return (
      <div className="page-block-thumb is-table">
        <table>
          <thead>
            <tr>
              {header.slice(0, 4).map((cell, index) => (
                <th key={index}>{plainText(cell)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.slice(0, 4).map((cell, cellIndex) => (
                  <td key={cellIndex}>{plainText(cell)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (block.kind === "bullets") {
    const items = block.items
      .map((item) => plainText(item.text))
      .filter((text) => text.trim().length > 0)
      .slice(0, 2);
    return (
      <div className="page-block-thumb is-bullets">
        {plainText(block.title ?? "").trim().length > 0 && (
          <b>{plainText(block.title ?? "")}</b>
        )}
        {items.map((text, index) => (
          <span key={index}>
            <i />
            {text}
          </span>
        ))}
        {items.length === 0 && <span className="is-empty">空要点</span>}
      </div>
    );
  }
  if (block.kind === "code") {
    return (
      <div className="page-block-thumb is-code">
        {block.code.split("\n").slice(0, 2).map((line, index) => (
          <span key={index}>{line || " "}</span>
        ))}
      </div>
    );
  }
  if (block.kind === "references") {
    const items = block.items
      .map((item) => plainText(item))
      .filter((text) => text.trim().length > 0)
      .slice(0, 2);
    return (
      <div className="page-block-thumb is-refs">
        {items.map((text, index) => (
          <span key={index}>{text}</span>
        ))}
        {items.length === 0 && <span className="is-empty">空文献</span>}
      </div>
    );
  }
  return (
    <div className="page-block-thumb is-text">
      <b>{plainText(block.label ?? "") || blockKindLabel[block.kind]}</b>
      <span>{plainText(block.body)}</span>
    </div>
  );
}

export function PageBlocksPanel({
  slide,
  assetUrls,
  onMoveBlock,
}: PageBlocksPanelProps) {
  const [open, setOpen] = useState(true);
  const [drag, setDrag] = useState<PanelDragState | null>(null);
  const [drop, setDrop] = useState<PanelDrop | null>(null);
  const dragRef = useRef<PanelDragRef | null>(null);
  const dropRef = useRef<PanelDrop | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const flipRef = useRef<Map<string, number> | null>(null);

  const panes = paneBlocks(slide);

  const captureFlip = () => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const scrollRect = scroll.getBoundingClientRect();
    const map = new Map<string, number>();
    for (const element of scroll.querySelectorAll<HTMLElement>(
      "[data-page-block-flip]",
    )) {
      element.getAnimations?.().forEach((animation) => animation.cancel());
      if (element.offsetParent === null) continue;
      const key = element.dataset.pageBlockFlip;
      if (!key) continue;
      map.set(
        key,
        element.getBoundingClientRect().top - scrollRect.top + scroll.scrollTop,
      );
    }
    flipRef.current = map;
  };

  const computeDrop = (x: number, y: number): PanelDrop | null => {
    const element = document.elementFromPoint(x, y) as HTMLElement | null;
    if (!element) return null;
    const placeholder = element.closest<HTMLElement>(
      "[data-page-block-placeholder]",
    );
    if (placeholder) {
      return {
        pane: Number(placeholder.dataset.pane ?? "0"),
        index: Number(placeholder.dataset.index ?? "0"),
      };
    }
    const row = element.closest<HTMLElement>("[data-page-block-row]");
    if (row) {
      const index = Number(row.dataset.index ?? "0");
      const rect = row.getBoundingClientRect();
      return {
        pane: Number(row.dataset.pane ?? "0"),
        index: index + (y > rect.top + rect.height / 2 ? 1 : 0),
      };
    }
    const head = element.closest<HTMLElement>("[data-page-block-head]");
    if (head) {
      return {
        pane: Number(head.dataset.pane ?? "0"),
        index: 0,
      };
    }
    const group = element.closest<HTMLElement>("[data-page-block-pane]");
    if (group) {
      return {
        pane: Number(group.dataset.pane ?? "0"),
        index: Number(group.dataset.count ?? "0"),
      };
    }
    const scroll = scrollRef.current;
    if (scroll) {
      const rect = scroll.getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
        return dropRef.current;
      }
    }
    return null;
  };

  const finishDrag = () => {
    const current = dragRef.current;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (current) {
      const scroll = scrollRef.current;
      if (scroll?.hasPointerCapture(current.pointerId)) {
        try {
          scroll.releasePointerCapture(current.pointerId);
        } catch {
          // 指针已经释放时忽略。
        }
      }
    }
    dragRef.current = null;
    dropRef.current = null;
    setDrag(null);
    setDrop(null);
  };

  const beginDrag = (
    event: ReactPointerEvent<HTMLDivElement>,
    block: Block,
    pane: number,
    index: number,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const grabY = event.clientY - rect.top;
    dragRef.current = {
      blockId: block.id,
      pane,
      index,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      pointerX: event.clientX,
      pointerY: event.clientY,
      active: false,
      needsHitTest: false,
      width: rect.width,
      grabY,
    };
    setDrag({
      blockId: block.id,
      block,
      width: rect.width,
      x: event.clientX,
      y: event.clientY - grabY,
      grabY,
      active: false,
    });
    setDrop(null);
  };

  useEffect(() => {
    if (!drag?.blockId) return;
    let rafStarted = false;

    const startLoop = () => {
      if (rafStarted) return;
      rafStarted = true;
      const tick = () => {
        rafRef.current = null;
        const current = dragRef.current;
        if (!current?.active) return;
        const ghost = ghostRef.current;
        if (ghost) {
          ghost.style.transform = `translate3d(${current.pointerX}px, ${
            current.pointerY - current.grabY
          }px, 0)`;
        }
        const scroll = scrollRef.current;
        if (scroll) {
          const rect = scroll.getBoundingClientRect();
          const before = scroll.scrollTop;
          scroll.scrollTop += scrollVelocity(
            current.pointerY,
            rect.top,
            rect.bottom,
          );
          if (scroll.scrollTop !== before) current.needsHitTest = true;
        }
        if (current.needsHitTest) {
          current.needsHitTest = false;
          const next = computeDrop(current.pointerX, current.pointerY);
          if (next) {
            if (!sameDrop(next, dropRef.current)) {
              captureFlip();
              dropRef.current = next;
              setDrop(next);
            }
          } else if (dropRef.current) {
            dropRef.current = null;
            setDrop(null);
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    };

    const onMove = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      current.pointerX = event.clientX;
      current.pointerY = event.clientY;
      current.needsHitTest = true;
      if (!current.active) {
        const distance = Math.hypot(
          event.clientX - current.startX,
          event.clientY - current.startY,
        );
        if (distance < 6) return;
        current.active = true;
        captureFlip();
        const initial: PanelDrop = {
          pane: current.pane,
          index: current.index,
        };
        dropRef.current = initial;
        setDrop(initial);
        setDrag((previous) =>
          previous ? { ...previous, active: true } : previous,
        );
        try {
          scrollRef.current?.setPointerCapture?.(current.pointerId);
        } catch {
          // 指针捕获不可用时仍用 window 监听。
        }
        startLoop();
      }
      event.preventDefault();
    };

    const onUp = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      if (current.active) {
        const target = computeDrop(current.pointerX, current.pointerY);
        if (target) {
          const samePane = target.pane === current.pane;
          const noop =
            samePane &&
            (target.index === current.index ||
              target.index === current.index + 1);
          if (!noop) {
            captureFlip();
            onMoveBlock(current.blockId, target.pane, target.index);
          }
        }
      }
      finishDrag();
    };

    const onCancel = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      finishDrag();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      finishDrag();
    };

    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.blockId]);

  useLayoutEffect(() => {
    const previous = flipRef.current;
    if (!previous) return;
    flipRef.current = null;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const scroll = scrollRef.current;
    if (!scroll) return;
    const scrollRect = scroll.getBoundingClientRect();
    for (const element of scroll.querySelectorAll<HTMLElement>(
      "[data-page-block-flip]",
    )) {
      const key = element.dataset.pageBlockFlip;
      if (!key) continue;
      const oldTop = previous.get(key);
      if (oldTop === undefined || element.offsetParent === null) continue;
      const newTop =
        element.getBoundingClientRect().top - scrollRect.top + scroll.scrollTop;
      const delta = oldTop - newTop;
      if (Math.abs(delta) < 0.5) continue;
      element.animate(
        [
          { transform: `translateY(${delta}px)` },
          { transform: "translateY(0)" },
        ],
        { duration: 220, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
    }
  }, [drag?.active, drop, slide.blocks]);

  const placeholder = (pane: number, index: number) => (
    <div
      className="page-block-placeholder"
      data-page-block-placeholder
      data-pane={pane}
      data-index={index}
      aria-hidden="true"
    />
  );

  const rowContent = (block: Block) => (
    <>
      <span className="page-block-grip">
        <Icon name="grip" size={12} />
      </span>
      <BlockThumb block={block} assetUrls={assetUrls} />
      <span className="page-block-meta">
        <b>{blockKindLabel[block.kind]}</b>
        <span>{blockSummary(block)}</span>
      </span>
    </>
  );

  return (
    <section className="page-blocks-panel">
      <button
        type="button"
        className="page-blocks-head"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <span className="page-blocks-title">页内总览</span>
        <span className="page-blocks-count">
          {slide.blocks.length} 个内容块
        </span>
        <Icon name={open ? "up" : "down"} size={13} />
      </button>
      {open && (
        <div className="page-blocks-body" ref={scrollRef}>
          {panes.map((blocks, paneIndex) => (
            <section
              className="page-blocks-group"
              data-page-block-pane
              data-pane={paneIndex}
              data-count={blocks.length}
              key={paneIndex}
            >
              <div
                className="page-blocks-group-head"
                data-page-block-head
                data-pane={paneIndex}
              >
                <span>{paneLabel(slide.layout, paneIndex)}</span>
                <span>{blocks.length} 个</span>
              </div>
              <div className="page-blocks-list">
                {blocks.map((block, index) => (
                  <Fragment key={block.id}>
                    {drop?.pane === paneIndex && drop.index === index
                      ? placeholder(paneIndex, index)
                      : null}
                    <div
                      className={`page-block-row ${
                        drag?.active && drag.blockId === block.id
                          ? "is-dragging"
                          : ""
                      }`}
                      data-page-block-row
                      data-block-id={block.id}
                      data-pane={paneIndex}
                      data-index={index}
                      data-page-block-flip={`page-block-${block.id}`}
                      onPointerDown={(event) =>
                        beginDrag(event, block, paneIndex, index)
                      }
                    >
                      {rowContent(block)}
                    </div>
                  </Fragment>
                ))}
                {drop?.pane === paneIndex && drop.index === blocks.length
                  ? placeholder(paneIndex, blocks.length)
                  : null}
              </div>
            </section>
          ))}
          {slide.blocks.length === 0 && (
            <div className="page-blocks-empty">这一页还没有内容块</div>
          )}
        </div>
      )}

      {drag?.active &&
        createPortal(
          <div
            ref={ghostRef}
            className="page-block-ghost"
            style={{
              width: drag.width,
              transform: `translate3d(${drag.x}px, ${drag.y}px, 0)`,
            }}
          >
            {rowContent(drag.block)}
          </div>,
          document.body,
        )}
    </section>
  );
}
