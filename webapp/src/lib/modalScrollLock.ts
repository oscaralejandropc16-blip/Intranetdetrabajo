const MODAL_OVERLAY_SELECTOR =
  '.fixed.inset-0:not(.pointer-events-none), [role="dialog"][aria-modal="true"]';

function isVisibleModalElement(el: Element): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function hasVisibleModal(): boolean {
  const nodes = document.querySelectorAll(MODAL_OVERLAY_SELECTOR);
  for (let i = 0; i < nodes.length; i++) {
    if (isVisibleModalElement(nodes[i])) return true;
  }
  return false;
}

function findEnclosingOverlay(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const match = target.closest(MODAL_OVERLAY_SELECTOR);
  return match instanceof HTMLElement ? match : null;
}

function canScrollInDirection(
  target: EventTarget | null,
  overlayRoot: HTMLElement,
  deltaX: number,
  deltaY: number
): boolean {
  let node: HTMLElement | null = target instanceof HTMLElement ? target : null;
  while (node && node !== document.body) {
    if (node.tagName === 'INPUT' && (node as HTMLInputElement).type === 'range') {
      return true;
    }

    const style = window.getComputedStyle(node);
    const canScrollY =
      (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
      node.scrollHeight > node.clientHeight + 1;
    const canScrollX =
      (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
      node.scrollWidth > node.clientWidth + 1;

    if (canScrollX && Math.abs(deltaX) > Math.abs(deltaY)) {
      if (deltaX > 0 && node.scrollLeft > 0) return true;
      if (deltaX < 0 && node.scrollLeft + node.clientWidth < node.scrollWidth - 1) return true;
    }

    if (canScrollY) {
      if (deltaY === 0) return true;
      if (deltaY > 0 && node.scrollTop > 0) return true;
      if (deltaY < 0 && node.scrollTop + node.clientHeight < node.scrollHeight - 1) return true;
    }

    if (node === overlayRoot) break;
    node = node.parentElement;
  }
  return false;
}

let activeSyncFn: (() => void) | null = null;

/** Solicita reevaluar el bloqueo de scroll cuando un modal cambia su visibilidad. */
export function syncGlobalModalScrollLock(): void {
  activeSyncFn?.();
}

/**
 * Bloquea el scroll de fondo en iOS Safari, Android y escritorio cada vez que
 * existe cualquier modal abierto en el DOM (.fixed.inset-0 o [role="dialog"]).
 */
export function installGlobalModalScrollLock(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  let isLocked = false;
  let savedScrollY = 0;
  let savedBodyStyles: {
    position: string;
    top: string;
    left: string;
    right: string;
    width: string;
    overflow: string;
    overscrollBehavior: string;
  } | null = null;

  let lastTouchX = 0;
  let lastTouchY = 0;
  let scheduled = false;

  const onTouchStart = (e: TouchEvent) => {
    if (e.touches.length === 1) {
      lastTouchX = e.touches[0].clientX;
      lastTouchY = e.touches[0].clientY;
    }
  };

  const onTouchMove = (e: TouchEvent) => {
    if (!isLocked || e.touches.length !== 1) return;

    const currentX = e.touches[0].clientX;
    const currentY = e.touches[0].clientY;
    const deltaX = currentX - lastTouchX;
    const deltaY = currentY - lastTouchY;
    lastTouchX = currentX;
    lastTouchY = currentY;

    const overlay = findEnclosingOverlay(e.target);
    const allowScrollEl =
      e.target instanceof Element
        ? e.target.closest('[data-modal-allow-scroll="true"]')
        : null;
    const scrollRoot =
      overlay || (allowScrollEl instanceof HTMLElement ? allowScrollEl : null);
    if (!scrollRoot || !canScrollInDirection(e.target, scrollRoot, deltaX, deltaY)) {
      if (e.cancelable) e.preventDefault();
    }
  };

  const lockScroll = () => {
    if (isLocked) return;
    isLocked = true;
    savedScrollY = window.scrollY || document.documentElement.scrollTop || 0;
    const bodyStyle = document.body.style;
    savedBodyStyles = {
      position: bodyStyle.position,
      top: bodyStyle.top,
      left: bodyStyle.left,
      right: bodyStyle.right,
      width: bodyStyle.width,
      overflow: bodyStyle.overflow,
      overscrollBehavior: bodyStyle.overscrollBehavior,
    };

    document.documentElement.classList.add('kant-modal-open');
    bodyStyle.position = 'fixed';
    bodyStyle.top = `-${savedScrollY}px`;
    bodyStyle.left = '0';
    bodyStyle.right = '0';
    bodyStyle.width = '100%';
    bodyStyle.overflow = 'hidden';
    bodyStyle.overscrollBehavior = 'none';

    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchmove', onTouchMove, { passive: false });
  };

  const unlockScroll = () => {
    if (!isLocked) return;
    isLocked = false;

    document.removeEventListener('touchstart', onTouchStart);
    document.removeEventListener('touchmove', onTouchMove);

    document.documentElement.classList.remove('kant-modal-open');
    const bodyStyle = document.body.style;
    if (savedBodyStyles) {
      bodyStyle.position = savedBodyStyles.position;
      bodyStyle.top = savedBodyStyles.top;
      bodyStyle.left = savedBodyStyles.left;
      bodyStyle.right = savedBodyStyles.right;
      bodyStyle.width = savedBodyStyles.width;
      bodyStyle.overflow = savedBodyStyles.overflow;
      bodyStyle.overscrollBehavior = savedBodyStyles.overscrollBehavior;
      savedBodyStyles = null;
    }

    const htmlEl = document.documentElement;
    const prevScrollBehavior = htmlEl.style.scrollBehavior;
    htmlEl.style.scrollBehavior = 'auto';
    window.scrollTo(0, savedScrollY);
    htmlEl.style.scrollBehavior = prevScrollBehavior;
  };

  const evaluate = () => {
    scheduled = false;
    if (hasVisibleModal()) {
      lockScroll();
    } else {
      unlockScroll();
    }
  };

  const scheduleEvaluate = () => {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(evaluate);
  };

  activeSyncFn = evaluate;

  const observer = new MutationObserver(scheduleEvaluate);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'hidden', 'aria-hidden'],
  });

  evaluate();

  return () => {
    observer.disconnect();
    if (activeSyncFn === evaluate) {
      activeSyncFn = null;
    }
    unlockScroll();
  };
}
