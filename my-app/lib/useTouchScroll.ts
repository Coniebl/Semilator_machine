import { useRef, useEffect } from "react";

/**
 * useTouchScroll
 * Provides smooth finger-drag & mouse-drag inertial scrolling for Raspberry Pi
 * Wayland touchscreens (including USB touchscreens that report as mouse pointers
 * and drags that start on top of buttons).
 */
export function useTouchScroll<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const DRAG_THRESHOLD = 8;
    let isDown = false;
    let isDragging = false;
    let suppressNextClick = false;
    let activePointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    let startScrollTop = 0;
    let lastY = 0;
    let velocity = 0;
    let lastTime = 0;
    let animId: number | null = null;
    let suppressTimer: ReturnType<typeof setTimeout> | null = null;

    const stopMomentum = () => {
      if (animId !== null) {
        cancelAnimationFrame(animId);
        animId = null;
      }
    };

    const clearSuppressTimer = () => {
      if (suppressTimer !== null) {
        clearTimeout(suppressTimer);
        suppressTimer = null;
      }
    };

    const isInteractiveInput = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "OPTION";
    };

    const isOnNativeScrollbar = (clientX: number) => {
      const rect = el.getBoundingClientRect();
      return clientX > rect.left + el.clientWidth;
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (isInteractiveInput(e.target)) return;
      if (isOnNativeScrollbar(e.clientX)) return;

      stopMomentum();
      clearSuppressTimer();
      suppressNextClick = false;
      isDown = true;
      isDragging = false;
      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      lastY = startY;
      startScrollTop = el.scrollTop;
      lastTime = performance.now();
      velocity = 0;
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!isDown || e.pointerId !== activePointerId) return;

      const currentX = e.clientX;
      const currentY = e.clientY;
      const deltaX = currentX - startX;
      const deltaY = currentY - startY;

      if (!isDragging) {
        if (Math.abs(deltaX) > DRAG_THRESHOLD && Math.abs(deltaX) > Math.abs(deltaY)) {
          // Horizontal gesture (e.g. swipe-to-delete) — yield to horizontal handler
          isDown = false;
          activePointerId = null;
          return;
        }
        if (Math.abs(deltaY) > DRAG_THRESHOLD) {
          isDragging = true;
          suppressNextClick = true;
          try {
            el.setPointerCapture(e.pointerId);
          } catch {}
        }
      }

      if (!isDragging) return;

      const now = performance.now();
      const dt = now - lastTime;
      if (dt > 0) {
        velocity = (currentY - lastY) / dt;
      }
      lastY = currentY;
      lastTime = now;

      el.scrollTop = startScrollTop - deltaY;
    };

    const releaseCapture = (pointerId: number) => {
      try {
        if (el.hasPointerCapture(pointerId)) {
          el.releasePointerCapture(pointerId);
        }
      } catch {}
    };

    const finishDrag = (e: PointerEvent) => {
      if (!isDown || e.pointerId !== activePointerId) return;
      releaseCapture(e.pointerId);
      isDown = false;
      activePointerId = null;

      if (isDragging) {
        let currentVelocity = velocity * 14;
        const decay = 0.92;

        const step = () => {
          if (Math.abs(currentVelocity) < 0.5) {
            animId = null;
            return;
          }
          el.scrollTop -= currentVelocity;
          currentVelocity *= decay;
          animId = requestAnimationFrame(step);
        };

        if (Math.abs(currentVelocity) > 1) {
          animId = requestAnimationFrame(step);
        }

        // Clear click suppression shortly after pointerup
        clearSuppressTimer();
        suppressTimer = setTimeout(() => {
          suppressNextClick = false;
          suppressTimer = null;
        }, 120);
      }

      isDragging = false;
    };

    const handlePointerCancel = (e: PointerEvent) => {
      if (e.pointerId !== activePointerId) return;
      releaseCapture(e.pointerId);
      isDown = false;
      isDragging = false;
      activePointerId = null;
    };

    const handleClickCapture = (e: MouseEvent) => {
      if (suppressNextClick) {
        e.preventDefault();
        e.stopPropagation();
        suppressNextClick = false;
        clearSuppressTimer();
      }
    };

    el.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", handlePointerCancel);
    el.addEventListener("click", handleClickCapture, true);

    return () => {
      stopMomentum();
      clearSuppressTimer();
      el.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", finishDrag);
      window.removeEventListener("pointercancel", handlePointerCancel);
      el.removeEventListener("click", handleClickCapture, true);
    };
  }, []);

  return ref;
}
