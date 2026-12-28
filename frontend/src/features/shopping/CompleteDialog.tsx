import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { CheckCheck, Refrigerator, Receipt } from 'lucide-react';
import type { ShoppingListDetail } from '@shared/api-types';
import { Button, Dialog, Field, Input, LinkButton, Switch } from '@/components/ui';
import { formatEuros, NBSP, plural } from '@/lib/format';
import { usePrefersReducedMotion } from '@/lib/hooks';
import { pantryPreview, parseEuroInput } from './model';

export interface CompleteChoice {
  actualTotalCents: number | null;
  moveToPantry: boolean;
  carryOverUnchecked: boolean;
}

export interface CompleteDialogProps {
  open: boolean;
  list: ShoppingListDetail;
  loading: boolean;
  onClose: () => void;
  onConfirm: (choice: CompleteChoice) => void;
}

const MAX_TICKET_CENTS = 10_000_000;

/** « J'ai fini mes courses » : montant du ticket (facultatif), rangement au placard, report des non cochés. */
export function CompleteDialog({ open, list, loading, onClose, onConfirm }: CompleteDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title="J’ai fini mes courses" emoji="🧾" size="md" dismissible={!loading}>
      {open && <CompleteForm list={list} loading={loading} onClose={onClose} onConfirm={onConfirm} />}
    </Dialog>
  );
}

function CompleteForm({ list, loading, onClose, onConfirm }: Omit<CompleteDialogProps, 'open'>) {
  const preview = useMemo(() => pantryPreview(list), [list]);
  const checkedFood = preview.checkedFood;
  const unchecked = list.itemCount - list.checkedCount;
  const [ticket, setTicket] = useState('');
  const [moveToPantry, setMoveToPantry] = useState(checkedFood > 0);
  const [carryOver, setCarryOver] = useState(unchecked > 0);
  const cents = parseEuroInput(ticket);
  const ticketError = cents !== null && (Number.isNaN(cents) || cents < 1) ? 'Montant invalide (ex. 87,40).' : cents !== null && cents > MAX_TICKET_CENTS ? 'Montant trop élevé.' : null;
  const estimated = list.checkedEstimatedCents ?? 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ticketError) return;
    onConfirm({ actualTotalCents: cents, moveToPantry: moveToPantry && checkedFood > 0, carryOverUnchecked: carryOver && unchecked > 0 });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex items-center gap-3 rounded-2xl bg-basil-soft px-4 py-3">
        <CheckCheck className="size-6 shrink-0 text-basil-ink" aria-hidden="true" />
        <p className="tabular text-[15px] text-ink">
          <strong>
            {list.checkedCount}
            {NBSP}/{NBSP}
            {list.itemCount}
          </strong>{' '}
          {plural(list.checkedCount, 'article coché', 'articles cochés')}
          {estimated > 0 && (
            <>
              {' '}
              · <strong>{formatEuros(estimated)}</strong> estimés dans le caddie
            </>
          )}
        </p>
      </div>
      {list.checkedCount === 0 && <p className="rounded-2xl bg-saffron-soft px-4 py-2.5 text-[13px] font-medium text-saffron-ink">Aucun article coché : la liste sera simplement archivée.</p>}

      <Field label="Montant du ticket" optional hint="Enregistré dans les dépenses de la semaine et comparé à l’estimation." error={ticketError ?? undefined}>
        <Input
          value={ticket}
          onChange={(e) => setTicket(e.target.value)}
          inputMode="decimal"
          placeholder={estimated > 0 ? (estimated / 100).toFixed(2).replace('.', ',') : '0,00'}
          leftIcon={<Receipt />}
          rightSlot={<span className="pr-2">€</span>}
          autoComplete="off"
          data-autofocus="true"
        />
      </Field>

      <div className="flex flex-col gap-1 rounded-2xl border border-line p-3">
        <Switch
          checked={moveToPantry && checkedFood > 0}
          onChange={setMoveToPantry}
          disabled={checkedFood === 0}
          label="Ranger les produits au placard"
          description={checkedFood > 0 ? <PantryDescription preview={preview} /> : 'Aucun produit alimentaire coché.'}
        />
        <Switch
          checked={carryOver && unchecked > 0}
          onChange={setCarryOver}
          disabled={unchecked === 0}
          label="Reporter les articles non pris"
          description={unchecked > 0 ? `${unchecked}${NBSP}${plural(unchecked, 'article reste', 'articles restent')} sur la prochaine liste.` : 'Tout a été pris.'}
        />
      </div>

      <div className="mt-1 flex flex-col-reverse gap-2 border-t border-line/70 pt-4 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onClose} disabled={loading}>
          Pas encore
        </Button>
        <Button type="submit" tone="basil" loading={loading} disabled={!!ticketError} leftIcon={<CheckCheck />}>
          Terminer les courses
        </Button>
      </div>
    </form>
  );
}

/**
 * Ce qui sera rangé (PANTRY-1, même calcul que le serveur) : pour les articles du menu, seulement
 * les restes — ce que les repas de la semaine n'utiliseront pas ; les ajouts hors menu en entier.
 */
function PantryDescription({ preview }: { preview: ReturnType<typeof pantryPreview> }) {
  const { menuCount, otherCount, leftoverCount, leftoverCents, examples } = preview;
  const others =
    otherCount > 0 ? (otherCount === 1 ? ' L’article ajouté hors menu y va en entier.' : ` Les ${otherCount}${NBSP}articles ajoutés hors menu y vont en entier.`) : '';
  if (menuCount === 0) {
    return (
      <>
        {otherCount}
        {NBSP}
        {plural(otherCount, 'produit alimentaire coché rejoint', 'produits alimentaires cochés rejoignent')} le frigo, le congélateur ou le placard.
      </>
    );
  }
  let detail: string;
  if (leftoverCount === 0) {
    detail = ' Ici, rien : les repas utiliseront tout.';
  } else {
    const value = leftoverCents > 0 ? `, ~${formatEuros(leftoverCents)}` : '';
    const more = leftoverCount - examples.length;
    const listed =
      examples.length === 0
        ? `${leftoverCount}${NBSP}${plural(leftoverCount, 'produit', 'produits')}`
        : more > 0
          ? `${examples.join(', ')} et ${more}${NBSP}${plural(more, 'autre', 'autres')}`
          : examples.length > 1
            ? `${examples.slice(0, -1).join(', ')} et ${examples[examples.length - 1]}`
            : examples[0];
    detail = ` Ici : ${listed}${value}.`;
  }
  return (
    <>
      Seuls les <strong className="font-semibold text-ink">restes</strong> y sont rangés : ce que les repas de la semaine n’utiliseront pas.
      {detail}
      {others}
    </>
  );
}

// ---------------------------------------------------------------------------
// Célébration
// ---------------------------------------------------------------------------

const CONFETTI_COLORS = ['var(--color-tomato)', 'var(--color-basil)', 'var(--color-saffron)', 'var(--color-blueberry)', 'var(--color-aubergine)'];
const CONFETTI_EMOJIS = ['🥕', '🧀', '🥖', '🍅', '🥑', '🍋'];

interface Piece {
  id: number;
  x: number;
  delay: number;
  duration: number;
  rotate: number;
  drift: number;
  size: number;
  color: string;
  emoji: string | null;
  round: boolean;
}

function makePieces(count: number): Piece[] {
  return Array.from({ length: count }, (_, i) => {
    const r = (n: number) => {
      const v = Math.sin((i + 1) * 9301 + n * 49297) * 233280;
      return v - Math.floor(v);
    };
    return {
      id: i,
      x: r(1) * 100,
      delay: r(2) * 0.35,
      duration: 1.6 + r(3) * 1.1,
      rotate: (r(4) - 0.5) * 720,
      drift: (r(5) - 0.5) * 120,
      size: 7 + r(6) * 7,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      emoji: i % 7 === 0 ? CONFETTI_EMOJIS[(i / 7) % CONFETTI_EMOJIS.length] : null,
      round: r(7) > 0.6,
    };
  });
}

/** Confettis légers (désactivés si l'utilisateur préfère réduire les animations). */
export function Confetti() {
  const reduced = usePrefersReducedMotion();
  const pieces = useMemo(() => makePieces(42), []);
  if (reduced || typeof document === 'undefined') return null;
  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[75] overflow-hidden" aria-hidden="true">
      {pieces.map((p) => (
        <motion.span
          key={p.id}
          className="absolute top-0 block"
          style={{ left: `${p.x}%` }}
          initial={{ y: '-8vh', x: 0, rotate: 0, opacity: 1 }}
          animate={{ y: '108vh', x: p.drift, rotate: p.rotate, opacity: [1, 1, 0.9, 0] }}
          transition={{ duration: p.duration, delay: p.delay, ease: [0.25, 0.4, 0.5, 1] }}
        >
          {p.emoji ? (
            <span className="text-xl leading-none">{p.emoji}</span>
          ) : (
            <span className="block" style={{ width: p.size, height: p.round ? p.size : p.size * 0.45, background: p.color, borderRadius: p.round ? 999 : 2 }} />
          )}
        </motion.span>
      ))}
    </div>,
    document.body,
  );
}

export interface CelebrationProps {
  list: ShoppingListDetail | null;
  onClose: () => void;
}

/** Bilan des courses terminées, avec confettis. */
export function CelebrationDialog({ list, onClose }: CelebrationProps) {
  const open = !!list;
  const actual = list?.actualCents ?? null;
  const estimated = list?.checkedEstimatedCents ?? list?.estimatedCents ?? 0;
  const diff = actual !== null ? actual - estimated : null;
  const pantry = list?.completion?.pantryItemsCreated ?? 0;
  const carried = list?.completion?.carriedOver ?? 0;
  return (
    <>
      {open && <Confetti key={list?.id} />}
      <Dialog
        open={open}
        onClose={onClose}
        title="Courses terminées !"
        description={list ? `${list.checkedCount}${NBSP}${plural(list.checkedCount, 'article', 'articles')} dans le caddie. Bravo, c’est rangé pour la semaine.` : undefined}
        emoji="🎉"
        size="sm"
        footer={
          <>
            {list && (
              <LinkButton to={`/courses/${list.id}`} variant="ghost" onClick={onClose} className="sm:mr-auto">
                Voir le récapitulatif
              </LinkButton>
            )}
            <Button tone="basil" onClick={onClose} data-autofocus="true">
              Nouvelle liste
            </Button>
          </>
        }
      >
        {list && (
          <ul className="flex flex-col gap-2">
            {actual !== null && (
              <li className="flex items-center gap-3 rounded-2xl bg-surface-2 px-4 py-3">
                <Receipt className="size-5 shrink-0 text-ink-soft" aria-hidden="true" />
                <p className="tabular text-[15px] text-ink">
                  Ticket : <strong>{formatEuros(actual)}</strong>
                  {diff !== null && estimated > 0 && (
                    <span className={diff <= 0 ? 'text-basil-ink' : 'text-tomato-ink'}>
                      {' '}
                      · {diff === 0 ? 'pile l’estimation' : `${formatEuros(Math.abs(diff))} ${diff < 0 ? 'de moins' : 'de plus'} que prévu`}
                    </span>
                  )}
                </p>
              </li>
            )}
            {pantry > 0 && (
              <li className="flex items-center gap-3 rounded-2xl bg-blueberry-soft px-4 py-3">
                <Refrigerator className="size-5 shrink-0 text-blueberry-ink" aria-hidden="true" />
                <p className="text-[15px] text-ink">
                  {pantry}
                  {NBSP}
                  {plural(pantry, 'produit rangé', 'produits rangés')} au placard.{' '}
                  <Link to="/placard" onClick={onClose} className="font-semibold text-blueberry-ink underline underline-offset-2">
                    Ajouter les dates
                  </Link>
                </p>
              </li>
            )}
            {carried > 0 && (
              <li className="flex items-center gap-3 rounded-2xl bg-saffron-soft px-4 py-3">
                <span className="text-lg leading-none" aria-hidden="true">
                  📝
                </span>
                <p className="text-[15px] text-ink">
                  {carried}
                  {NBSP}
                  {plural(carried, 'article reporté', 'articles reportés')} sur la nouvelle liste.
                </p>
              </li>
            )}
          </ul>
        )}
      </Dialog>
    </>
  );
}
