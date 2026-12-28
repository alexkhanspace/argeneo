import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, MotionConfig, useDragControls, type PanInfo } from 'motion/react';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useIsMobile } from '@/lib/hooks';
import { IconButton } from './Button';

// ---------------------------------------------------------------------------
// Comportements modaux partagés : pile (Échap ferme le plus haut), piège à focus,
// verrouillage du défilement, restitution du focus.
// ---------------------------------------------------------------------------

const modalStack: string[] = [];
let scrollLocks = 0;
let savedScroll: { overflow: string; paddingRight: string; htmlOverflow: string } | null = null;

function lockScroll() {
  if (scrollLocks++ > 0) return;
  const body = document.body;
  const scrollbar = window.innerWidth - document.documentElement.clientWidth;
  savedScroll = { overflow: body.style.overflow, paddingRight: body.style.paddingRight, htmlOverflow: document.documentElement.style.overflow };
  body.style.overflow = 'hidden';
  document.documentElement.style.overflow = 'hidden';
  if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`;
}

function unlockScroll() {
  if (--scrollLocks > 0 || !savedScroll) return;
  document.body.style.overflow = savedScroll.overflow;
  document.body.style.paddingRight = savedScroll.paddingRight;
  document.documentElement.style.overflow = savedScroll.htmlOverflow;
  savedScroll = null;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.hasAttribute('inert') && el.offsetParent !== null);
}

function useModalBehavior(panelRef: RefObject<HTMLElement | null>, onClose: () => void, dismissible: boolean, initialFocusRef?: RefObject<HTMLElement | null>) {
  const id = useId();
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    modalStack.push(id);
    lockScroll();

    const focusTimer = window.setTimeout(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const target = initialFocusRef?.current ?? panel.querySelector<HTMLElement>('[data-autofocus]') ?? focusables(panel).find((el) => !el.dataset.closeButton) ?? panel;
      target.focus({ preventScroll: true });
    }, 30);

    const onKeyDown = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== id) return;
      if (e.key === 'Escape') {
        if (!dismissible) return;
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const panel = panelRef.current;
      if (!panel) return;
      const items = focusables(panel);
      if (!items.length) {
        e.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !panel.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKeyDown);
      const i = modalStack.lastIndexOf(id);
      if (i >= 0) modalStack.splice(i, 1);
      unlockScroll();
      if (previouslyFocused && document.contains(previouslyFocused)) previouslyFocused.focus({ preventScroll: true });
    };
    // Le comportement est installé une fois par ouverture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

// ---------------------------------------------------------------------------
// Dialog
// ---------------------------------------------------------------------------

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Actions en pied (boutons) : pleine largeur et empilées sur mobile, alignées à droite sinon. */
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Emoji illustratif au-dessus du titre. */
  emoji?: string;
  /** false = ni Échap, ni clic extérieur, ni glisser ne ferment (action obligatoire). */
  dismissible?: boolean;
  hideCloseButton?: boolean;
  /** Élément à focaliser à l'ouverture (sinon [data-autofocus] ou premier champ). */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Sur mobile : bottom sheet (défaut) ou modale centrée. */
  mobileVariant?: 'sheet' | 'modal';
  /** Corps sans marges internes (images pleine largeur…). */
  flush?: boolean;
  className?: string;
}

const DIALOG_SIZES = { sm: 'sm:max-w-sm', md: 'sm:max-w-lg', lg: 'sm:max-w-2xl', xl: 'sm:max-w-4xl' } as const;

/**
 * Fenêtre modale (bottom sheet sur mobile, glisser vers le bas pour fermer).
 *   <Dialog open={open} onClose={() => setOpen(false)} title="Reporter le repas" description="…"
 *     footer={<><Button variant="ghost" onClick={close}>Annuler</Button><Button onClick={save}>Reporter</Button></>}>
 *     …contenu…
 *   </Dialog>
 */
export function Dialog(props: DialogProps) {
  return (
    <Portal>
      <MotionConfig reducedMotion="user">
        <AnimatePresence>{props.open && <DialogLayer {...props} />}</AnimatePresence>
      </MotionConfig>
    </Portal>
  );
}

function Portal({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(children, document.body);
}

function DialogLayer({ onClose, title, description, children, footer, size = 'md', emoji, dismissible = true, hideCloseButton, initialFocusRef, mobileVariant = 'sheet', flush, className }: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  const isMobile = useIsMobile();
  const asSheet = isMobile && mobileVariant === 'sheet';
  const dragControls = useDragControls();
  useModalBehavior(panelRef, onClose, dismissible, initialFocusRef);

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (dismissible && (info.offset.y > 110 || info.velocity.y > 600)) onClose();
  };

  return (
    <div className={cn('fixed inset-0 z-[70] flex justify-center', asSheet ? 'items-end' : 'items-center p-4 sm:p-6')}>
      <motion.div
        className="absolute inset-0 bg-overlay backdrop-blur-[3px]"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        onClick={() => dismissible && onClose()}
        aria-hidden="true"
      />
      <motion.div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={cn(
          'relative flex w-full flex-col overflow-hidden bg-surface text-ink shadow-pop outline-none',
          asSheet ? 'max-h-[92dvh] rounded-t-[28px]' : cn('max-h-[min(88dvh,900px)] rounded-[28px]', DIALOG_SIZES[size], 'max-w-[calc(100vw-2rem)]'),
          className,
        )}
        initial={asSheet ? { y: '100%' } : { opacity: 0, scale: 0.96, y: 10 }}
        animate={asSheet ? { y: 0 } : { opacity: 1, scale: 1, y: 0 }}
        exit={asSheet ? { y: '100%' } : { opacity: 0, scale: 0.97, y: 6 }}
        transition={asSheet ? { type: 'spring', stiffness: 420, damping: 40 } : { duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        drag={asSheet ? 'y' : false}
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.7 }}
        onDragEnd={onDragEnd}
      >
        {asSheet && (
          <div className="flex shrink-0 cursor-grab touch-none justify-center pt-2.5 pb-1 active:cursor-grabbing" onPointerDown={(e) => dismissible && dragControls.start(e)} aria-hidden="true">
            <span className="h-1.5 w-10 rounded-full bg-line-strong" />
          </div>
        )}
        <div className={cn('flex shrink-0 items-start gap-3 px-5 sm:px-7', asSheet ? 'pt-2 pb-3' : 'pt-6 pb-3')}>
          <div className="min-w-0 flex-1">
            {emoji && (
              <div className="mb-3 inline-flex size-14 items-center justify-center rounded-2xl bg-surface-2 text-3xl leading-none" aria-hidden="true">
                {emoji}
              </div>
            )}
            <h2 id={titleId} className="font-display text-[22px] leading-tight font-semibold tracking-[-0.01em] text-ink">
              {title}
            </h2>
            {description && (
              <p id={descId} className="mt-1.5 text-[15px] leading-snug text-ink-soft">
                {description}
              </p>
            )}
          </div>
          {!hideCloseButton && dismissible && <IconButton aria-label="Fermer" icon={<X />} size="sm" variant="ghost" className="-mt-1 -mr-2" onClick={onClose} data-close-button="true" />}
        </div>
        {children !== undefined && children !== null && (
          <div className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain', !flush && 'px-5 pb-5 sm:px-7 sm:pb-6', !footer && asSheet && 'pb-[max(1.25rem,env(safe-area-inset-bottom))]')}>{children}</div>
        )}
        {footer && (
          <div
            className={cn(
              'flex shrink-0 flex-col-reverse gap-2 border-t border-line/70 bg-surface px-5 pt-3 sm:flex-row sm:justify-end sm:px-7 [&>*]:w-full sm:[&>*]:w-auto',
              asSheet ? 'pb-[max(1rem,env(safe-area-inset-bottom))]' : 'pb-5',
            )}
          >
            {footer}
          </div>
        )}
      </motion.div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sheet (panneau latéral ou bas)
// ---------------------------------------------------------------------------

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** right (défaut), left, bottom. */
  side?: 'right' | 'left' | 'bottom';
  /** Largeur max des panneaux latéraux. */
  width?: 'sm' | 'md' | 'lg';
  /** Masque visuellement le titre (reste lu par les lecteurs d'écran). */
  hideTitle?: boolean;
  className?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
}

const SHEET_WIDTHS = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-xl' } as const;

/** Panneau coulissant (filtres, détails, menu « Plus »). Échap, clic extérieur et glisser (bas) ferment. */
export function Sheet(props: SheetProps) {
  return (
    <Portal>
      <MotionConfig reducedMotion="user">
        <AnimatePresence>{props.open && <SheetLayer {...props} />}</AnimatePresence>
      </MotionConfig>
    </Portal>
  );
}

function SheetLayer({ onClose, title, description, children, footer, side = 'right', width = 'md', hideTitle, className, initialFocusRef }: SheetProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  const dragControls = useDragControls();
  useModalBehavior(panelRef, onClose, true, initialFocusRef);
  const bottom = side === 'bottom';
  const offscreen = bottom ? { y: '100%' } : { x: side === 'right' ? '100%' : '-100%' };

  return (
    <div className={cn('fixed inset-0 z-[70] flex', bottom ? 'items-end justify-center' : side === 'right' ? 'justify-end' : 'justify-start')}>
      <motion.div
        className="absolute inset-0 bg-overlay backdrop-blur-[3px]"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        onClick={onClose}
        aria-hidden="true"
      />
      <motion.div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={cn(
          'relative flex flex-col overflow-hidden bg-surface text-ink shadow-pop outline-none',
          bottom ? 'max-h-[92dvh] w-full rounded-t-[28px] sm:max-w-lg' : cn('h-full w-[88vw]', SHEET_WIDTHS[width], side === 'right' ? 'rounded-l-[28px]' : 'rounded-r-[28px]'),
          className,
        )}
        initial={offscreen}
        animate={{ x: 0, y: 0 }}
        exit={offscreen}
        transition={{ type: 'spring', stiffness: 400, damping: 40 }}
        drag={bottom ? 'y' : false}
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.7 }}
        onDragEnd={(_, info) => {
          if (info.offset.y > 110 || info.velocity.y > 600) onClose();
        }}
      >
        {bottom && (
          <div className="flex shrink-0 cursor-grab touch-none justify-center pt-2.5 pb-1" onPointerDown={(e) => dragControls.start(e)} aria-hidden="true">
            <span className="h-1.5 w-10 rounded-full bg-line-strong" />
          </div>
        )}
        <div className={cn('flex shrink-0 items-start gap-3 px-5', bottom ? 'pt-1 pb-2' : 'pt-[max(1.25rem,env(safe-area-inset-top))] pb-3', hideTitle && 'justify-end')}>
          <div className={cn('min-w-0 flex-1', hideTitle && 'sr-only')}>
            <h2 id={titleId} className="font-display text-xl font-semibold tracking-[-0.01em] text-ink">
              {title}
            </h2>
            {description && (
              <p id={descId} className="mt-1 text-sm text-ink-soft">
                {description}
              </p>
            )}
          </div>
          <IconButton aria-label="Fermer" icon={<X />} size="sm" className="-mr-2" onClick={onClose} data-close-button="true" />
        </div>
        <div className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain px-5', footer ? 'pb-4' : 'pb-[max(1.25rem,env(safe-area-inset-bottom))]')}>{children}</div>
        {footer && <div className="flex shrink-0 flex-wrap gap-2 border-t border-line/70 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div>}
      </motion.div>
    </div>
  );
}
