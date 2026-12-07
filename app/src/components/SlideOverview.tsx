import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import type { Project, Section, Slide } from "../types";
import { plainText } from "../lib/text";
import { Icon } from "./Icons";
import { SlidePreview } from "./SlidePreview";

interface SlideOverviewProps {
  project: Project;
  assetUrls: Map<string, string>;
  selectedId: string;
  onSelect: (slideId: string, sectionId: string) => void;
  onReorder: (slideId: string, sectionId: string, insertIndex: number) => void;
  onClose: () => void;
}

interface OverviewDrop {
  sectionId: string;
  renderIndex: number;
}

interface OverviewDrag {
  slideId: string;
  title: string;
  page: number;
  sectionId: string;
  index: number;
  pointerId: number;
  startX: number;
  startY: number;
  pointerX: number;
  pointerY: number;
  active: boolean;
  needsHitTest: boolean;
  width: number;
  grabX: number;
  grabY: number;
}

interface OverviewDragState {
  slideId: string;
  title: string;
  page: number;
  width: number;
  x: number;
  y: number;
  grabX: number;
  grabY: number;
  active: boolean;
}

function overviewInsertIndex(
  drop: OverviewDrop,
  sourceSectionId: string,
  sourceIndex: number,
): number {
  let index = drop.renderIndex;
  if (drop.sectionId === sourceSectionId && sourceIndex < index) {
    index -= 1;
  }
  return Math.max(0, index);
}

function sameDrop(left: OverviewDrop | null, right: OverviewDrop | null): boolean {
  if (!left || !right) return left === right;
  return (
    left.sectionId === right.sectionId &&
    left.renderIndex === right.renderIndex
  );
}

function scrollVelocity(
  pointerY: number,
  top: number,
  bottom: number,
  edge = 48,
  max = 18,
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

export function SlideOverview({
  project,
  assetUrls,
  selectedId,
  onSelect,
  onReorder,
  onClose,
}: SlideOverviewProps) {
  const allSlides = useMemo(
    () => project.sections.flatMap((section) => section.slides),
    [project.sections],
  );
  const pageMap = useMemo(() => {
    const map = new Map<string, number>();
    allSlides.forEach((slide, index) => map.set(slide.id, index + 1));
    return map;
  }, [allSlides]);
  const total = allSlides.length;

  const [drag, setDrag] = useState<OverviewDragState | null>(null);
  const [drop, setDrop] = useState<OverviewDrop | null>(null);
  const dragRef = useRef<OverviewDrag | null>(null);
  const dropRef = useRef<OverviewDrop | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const flipRef = useRef<Map<string, number> | null>(null);
  const suppressClickUntil = useRef(0);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const captureFlip = () => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const scrollRect = scroll.getBoundingClientRect();
    const map = new Map<string, number>();
    for (const element of scroll.querySelectorAll<HTMLElement>("[data-sorter-flip]")) {
      element.getAnimations?.().forEach((animation) => animation.cancel());
      if (element.offsetParent === null) continue;
      const key = element.dataset.sorterFlip;
      if (!key) continue;
      map.set(
        key,
        element.getBoundingClientRect().top - scrollRect.top + scroll.scrollTop,
      );
    }
    flipRef.current = map;
  };

  const computeDrop = (x: number, y: number): OverviewDrop | null => {
    const element = document.elementFromPoint(x, y) as HTMLElement | null;
    const target = element?.closest<HTMLElement>("[data-sorter-drop]");
    if (!target) {
      const scroll = scrollRef.current;
      if (scroll) {
        const rect = scroll.getBoundingClientRect();
        if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
          return dropRef.current;
        }
      }
      return null;
    }
    const sectionId = target.dataset.sectionId;
    if (!sectionId) return null;
    const kind = target.dataset.sorterDrop;
    if (kind === "card") {
      const index = Number(target.dataset.index ?? "0");
      const rect = target.getBoundingClientRect();
      const after = x > rect.left + rect.width / 2;
      return { sectionId, renderIndex: index + (after ? 1 : 0) };
    }
    if (kind === "placeholder") {
      return {
        sectionId,
        renderIndex: Number(target.dataset.index ?? "0"),
      };
    }
    if (kind === "grid") {
      const section = project.sections.find((item) => item.id === sectionId);
      return { sectionId, renderIndex: section?.slides.length ?? 0 };
    }
    return { sectionId, renderIndex: 0 };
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
    slide: Slide,
    section: Section,
    index: number,
  ) => {
    if (event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const title = plainText(slide.title) || "未命名";
    const page = pageMap.get(slide.id) ?? 0;
    const grabX = event.clientX - rect.left;
    const grabY = event.clientY - rect.top;
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // 指针捕获不可用时仍用 window 监听。
    }
    dragRef.current = {
      slideId: slide.id,
      title,
      page,
      sectionId: section.id,
      index,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      pointerX: event.clientX,
      pointerY: event.clientY,
      active: false,
      needsHitTest: false,
      width: rect.width,
      grabX,
      grabY,
    };
    suppressClickUntil.current = 0;
    setDrag({
      slideId: slide.id,
      title,
      page,
      width: rect.width,
      x: event.clientX,
      y: event.clientY,
      grabX,
      grabY,
      active: false,
    });
  };

  useEffect(() => {
    if (!drag?.slideId) return;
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
          ghost.style.transform = `translate3d(${
            current.pointerX - current.grabX
          }px, ${current.pointerY - current.grabY}px, 0)`;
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
        suppressClickUntil.current = performance.now() + 350;
        captureFlip();
        const initial: OverviewDrop = {
          sectionId: current.sectionId,
          renderIndex: current.index,
        };
        dropRef.current = initial;
        setDrop(initial);
        setDrag((previous) =>
          previous
            ? {
                ...previous,
                active: true,
                x: current.pointerX,
                y: current.pointerY,
              }
            : previous,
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
        suppressClickUntil.current = performance.now() + 350;
        const target = computeDrop(current.pointerX, current.pointerY);
        if (target) {
          const insertIndex = overviewInsertIndex(
            target,
            current.sectionId,
            current.index,
          );
          const noop =
            target.sectionId === current.sectionId &&
            insertIndex === current.index;
          if (!noop) {
            captureFlip();
            onReorder(current.slideId, target.sectionId, insertIndex);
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

    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.slideId]);

  useLayoutEffect(() => {
    const previous = flipRef.current;
    if (!previous) return;
    flipRef.current = null;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const scroll = scrollRef.current;
    if (!scroll) return;
    const scrollRect = scroll.getBoundingClientRect();
    for (const element of scroll.querySelectorAll<HTMLElement>("[data-sorter-flip]")) {
      const key = element.dataset.sorterFlip;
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
  }, [drag?.active, drop, project.sections]);

  const fixedCards = [
    { kind: "cover" as const, label: "封面" },
    { kind: "toc" as const, label: "目录" },
    { kind: "ending" as const, label: "结尾" },
  ];

  const renderPlaceholder = (section: Section, index: number) => {
    if (!drag?.active) return null;
    if (drop?.sectionId !== section.id || drop.renderIndex !== index) return null;
    return (
      <div
        className="overview-card overview-placeholder"
        data-sorter-drop="placeholder"
        data-section-id={section.id}
        data-index={index}
        aria-hidden="true"
      >
        <div className="overview-thumb" />
        <div className="overview-meta">&nbsp;</div>
      </div>
    );
  };

  return createPortal(
    <div className="overview-backdrop" onMouseDown={onClose}>
      <div
        className="overview-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="页面总览"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="overview-head">
          <div>
            <h3>页面总览</h3>
            <p>共 {total} 页，拖动缩略图调整顺序</p>
          </div>
          <button className="btn primary" onClick={onClose}>
            完成
          </button>
        </header>
        <div className="overview-scroll" ref={scrollRef}>
          <section className="overview-fixed">
            <div className="overview-section-head">
              <h4>固定页面</h4>
              <span>不参与排序</span>
            </div>
            <div className="overview-grid">
              {fixedCards.map((item) => (
                <div className="overview-card fixed" key={item.kind}>
                  <div className="overview-thumb">
                    <SlidePreview
                      project={project}
                      pageKind={item.kind}
                      slide={null}
                      page={0}
                      total={total}
                      assetUrls={assetUrls}
                    />
                  </div>
                  <div className="overview-meta">{item.label}</div>
                </div>
              ))}
            </div>
          </section>
          {project.sections.map((section) => (
            <section className="overview-section" key={section.id}>
              <div
                className="overview-section-head"
                data-sorter-drop="section"
                data-section-id={section.id}
              >
                <h4>{section.title}</h4>
                <span>{section.slides.length} 页</span>
              </div>
              <div
                className="overview-grid"
                data-sorter-drop="grid"
                data-section-id={section.id}
              >
                {section.slides.map((slide, index) => (
                  <Fragment key={slide.id}>
                    {renderPlaceholder(section, index)}
                    <div
                      className={`overview-card ${
                        selectedId === slide.id ? "active" : ""
                      } ${
                        drag?.active && drag.slideId === slide.id
                          ? "is-dragging"
                          : ""
                      }`}
                      data-sorter-drop="card"
                      data-section-id={section.id}
                      data-index={index}
                      data-sorter-flip={`sorter-${slide.id}`}
                      onPointerDown={(event) =>
                        beginDrag(event, slide, section, index)
                      }
                      onClick={() => {
                        if (performance.now() < suppressClickUntil.current) return;
                        onSelect(slide.id, section.id);
                      }}
                    >
                      <div className="overview-thumb">
                        <SlidePreview
                          project={project}
                          pageKind="content"
                          slide={slide}
                          page={pageMap.get(slide.id) ?? 1}
                          total={total}
                          assetUrls={assetUrls}
                        />
                      </div>
                      <div className="overview-meta">
                        <b>第 {pageMap.get(slide.id)} 页</b>
                        <span>{plainText(slide.title) || "未命名"}</span>
                      </div>
                    </div>
                  </Fragment>
                ))}
                {renderPlaceholder(section, section.slides.length)}
              </div>
            </section>
          ))}
        </div>
      </div>
      {drag?.active &&
        createPortal(
          <div
            ref={ghostRef}
            className="overview-ghost"
            style={{
              width: drag.width,
              transform: `translate3d(${drag.x - drag.grabX}px, ${
                drag.y - drag.grabY
              }px, 0)`,
            }}
          >
            <div className="overview-thumb">
              <SlidePreview
                project={project}
                pageKind="content"
                slide={
                  allSlides.find((item) => item.id === drag.slideId) ?? null
                }
                page={drag.page}
                total={total}
                assetUrls={assetUrls}
              />
            </div>
            <div className="overview-meta">
              <b>第 {drag.page} 页</b>
              <span>{drag.title}</span>
            </div>
          </div>,
          document.body,
        )}
    </div>,
    document.body,
  );
}
