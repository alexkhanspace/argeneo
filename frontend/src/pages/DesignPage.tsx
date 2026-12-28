import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  ArrowRight,
  Bell,
  CalendarDays,
  ChefHat,
  Copy,
  Flame,
  Heart,
  Leaf,
  Pencil,
  PiggyBank,
  Plus,
  Share2,
  ShoppingBasket,
  Sparkles,
  Trash2,
  Utensils,
  Wallet,
} from 'lucide-react';
import {
  Avatar,
  Badge,
  Blob,
  BudgetGauge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardLink,
  CardTitle,
  Checkbox,
  Chip,
  ConfirmDialog,
  Dialog,
  Divider,
  DropdownMenu,
  EmptyState,
  Field,
  FoodVisual,
  IconButton,
  Input,
  LinkButton,
  ListItem,
  Logo,
  LogoMark,
  MinutesBadge,
  NumberStepper,
  PageHeader,
  Price,
  ProgressBar,
  RingProgress,
  SearchInput,
  Section,
  SegmentedControl,
  Select,
  Sheet,
  Skeleton,
  SkeletonCard,
  SkeletonText,
  Spinner,
  StatTile,
  Switch,
  TabPanel,
  Tabs,
  TagInput,
  Textarea,
  ThemeToggle,
  Tooltip,
  useConfirm,
  WeekNav,
} from '@/components/ui';
import { PageLoader } from '@/components/layout/PageLoader';
import {
  addDays,
  formatDateFr,
  formatEuros,
  formatKcal,
  formatMinutes,
  formatQuantity,
  formatWeekRange,
  mondayOf,
  pluralize,
  relativeDayFr,
  relativeDeadlineFr,
  slotLabel,
  todayIso,
} from '@/lib/format';
import { foodEmojiFor, gradientFor } from '@/lib/visual';
import { cn } from '@/lib/cn';

const SECTIONS = [
  { id: 'identite', label: 'Identité' },
  { id: 'boutons', label: 'Boutons' },
  { id: 'badges', label: 'Badges' },
  { id: 'formulaires', label: 'Formulaires' },
  { id: 'navigation', label: 'Navigation' },
  { id: 'cartes', label: 'Cartes' },
  { id: 'donnees', label: 'Données' },
  { id: 'visuels', label: 'Visuels' },
  { id: 'superpositions', label: 'Superpositions' },
  { id: 'etats', label: 'États' },
  { id: 'format', label: 'Formats' },
] as const;

const DISHES = [
  'Lasagnes de la grand-mère',
  'Velouté de potiron',
  'Poulet rôti',
  'Salade niçoise',
  'Curry de lentilles',
  'Tarte aux pommes',
  'Pizza maison',
  'Saumon gravlax',
  'Crêpes du dimanche',
  'Chili con carne',
  'Gratin dauphinois',
  'Omelette aux herbes',
];

const TONES = [
  { key: 'tomato', name: 'Tomate', role: 'Primaire', hex: '#E8553D' },
  { key: 'basil', name: 'Basilic', role: 'Succès, frais', hex: '#3FA34D' },
  { key: 'saffron', name: 'Safran', role: 'Accent, alerte douce', hex: '#F2B134' },
  { key: 'blueberry', name: 'Myrtille', role: 'Information', hex: '#4F6BED' },
  { key: 'aubergine', name: 'Aubergine', role: 'Secondaire', hex: '#6B3FA0' },
  { key: 'danger', name: 'Danger', role: 'Suppression, erreur', hex: '#B42318' },
] as const;

const SWATCH: Record<(typeof TONES)[number]['key'], { solid: string; strong: string; soft: string; ink: string }> = {
  tomato: { solid: 'bg-tomato', strong: 'bg-tomato-strong', soft: 'bg-tomato-soft', ink: 'text-tomato-ink' },
  basil: { solid: 'bg-basil', strong: 'bg-basil-strong', soft: 'bg-basil-soft', ink: 'text-basil-ink' },
  saffron: { solid: 'bg-saffron', strong: 'bg-saffron-strong', soft: 'bg-saffron-soft', ink: 'text-saffron-ink' },
  blueberry: { solid: 'bg-blueberry', strong: 'bg-blueberry-strong', soft: 'bg-blueberry-soft', ink: 'text-blueberry-ink' },
  aubergine: { solid: 'bg-aubergine', strong: 'bg-aubergine-strong', soft: 'bg-aubergine-soft', ink: 'text-aubergine-ink' },
  danger: { solid: 'bg-danger', strong: 'bg-danger-strong', soft: 'bg-danger-soft', ink: 'text-danger-ink' },
};

const FILTERS = [
  { key: 'rapide', icon: '⚡', label: 'Rapide', count: 18 },
  { key: 'enfants', icon: '🧒', label: 'Enfants', count: 9 },
  { key: 'vege', icon: '🥦', label: 'Végétarien', count: 12 },
  { key: 'batch', icon: '🍱', label: 'Batch cooking', count: 4 },
];

/** Bloc de démonstration : titre discret + contenu. */
function Demo({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <Card className={cn('flex min-w-0 flex-col gap-4', className)}>
      <p className="text-[11px] font-bold tracking-[0.12em] text-ink-soft uppercase">{title}</p>
      {children}
    </Card>
  );
}

/** Vitrine du design system Kourses (référence pour tous les écrans). */
export default function DesignPage() {
  const confirm = useConfirm();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [formDialogOpen, setFormDialogOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [persons, setPersons] = useState(4);
  const [servings, setServings] = useState(6);
  const [qty, setQty] = useState(1.5);
  const [notify, setNotify] = useState(true);
  const [leftovers, setLeftovers] = useState(false);
  const [checks, setChecks] = useState([true, false, false]);
  const [view, setView] = useState<'grille' | 'liste'>('grille');
  const [slot, setSlot] = useState<'midi' | 'soir'>('soir');
  const [maxTime, setMaxTime] = useState<'15' | '30' | '60'>('30');
  const [tab, setTab] = useState<'toutes' | 'famille' | 'gemini'>('toutes');
  const [pillTab, setPillTab] = useState<'semaine' | 'mois' | 'annee'>('semaine');
  const [search, setSearch] = useState('');
  const [likes, setLikes] = useState<string[]>(['Pâtes', 'Fromage']);
  const [dislikes, setDislikes] = useState<string[]>(['Champignons']);
  const [filters, setFilters] = useState<string[]>(['rapide']);
  const [monday, setMonday] = useState(mondayOf(todayIso()));
  const [budget, setBudget] = useState('120');
  const today = todayIso();

  const toggleFilter = (f: string) => setFilters((cur) => (cur.includes(f) ? cur.filter((x) => x !== f) : [...cur, f]));

  return (
    <div>
      {/* En-tête vitrine */}
      <div className="relative mb-6 overflow-hidden rounded-[32px] border border-line/70 bg-surface px-6 py-8 shadow-card sm:px-10 sm:py-12">
        <Blob className="absolute -top-24 -right-20 size-80 opacity-80" color="var(--color-tomato-soft)" seed="hero" />
        <Blob className="absolute -bottom-28 -left-16 size-72 opacity-70" color="var(--color-saffron-soft)" seed="hero2" />
        <span className="absolute top-8 right-10 hidden rotate-12 text-5xl animate-float sm:block" aria-hidden="true">
          🍅
        </span>
        <span className="absolute right-36 bottom-8 hidden -rotate-12 text-4xl animate-float [animation-delay:-3s] sm:block" aria-hidden="true">
          🌿
        </span>
        <div className="relative">
          <p className="mb-4 text-xs font-bold tracking-[0.12em] text-tomato-ink uppercase">Design system</p>
          <Logo size="xl" />
          <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-ink-soft">
            Chaleureux, appétissant, lisible en magasin. Tous les composants ci-dessous viennent de{' '}
            <code className="rounded-md bg-surface-3 px-1.5 py-0.5 text-[14px] text-ink">@/components/ui</code>.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <ThemeToggle variant="segmented" />
          </div>
        </div>
      </div>

      <nav
        aria-label="Sections de la vitrine"
        className="no-scrollbar sticky top-0 z-20 -mx-4 mb-4 flex gap-2 overflow-x-auto bg-canvas/85 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10"
      >
        {SECTIONS.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            className="inline-flex h-9 shrink-0 items-center rounded-full border border-line-strong bg-surface px-3.5 text-[13px] font-semibold text-ink transition-colors hover:bg-surface-2"
          >
            {s.label}
          </a>
        ))}
      </nav>

      {/* ------------------------------------------------------------------ */}
      <Section id="identite" title="Identité" icon="🎨" description="Logo, palette (clair et sombre), typographies." className="scroll-mt-20">
        <div className="grid gap-4 lg:grid-cols-3">
          <Demo title="Logo">
            <div className="flex flex-wrap items-end gap-5">
              <LogoMark size={64} title="Kourses" />
              <LogoMark size={40} />
              <LogoMark size={24} />
            </div>
            <Logo size="lg" tagline="Menus · courses · budget" />
            <Logo variant="wordmark" size="md" />
          </Demo>
          <Demo title="Typographie" className="lg:col-span-2">
            <div>
              <p className="font-display text-5xl leading-none font-semibold tracking-[-0.03em]">Fraunces</p>
              <p className="mt-2 text-sm text-ink-soft">Titres, chiffres clés, prix — font-display</p>
            </div>
            <div>
              <p className="text-3xl font-bold tracking-tight">Plus Jakarta Sans</p>
              <p className="mt-2 text-sm text-ink-soft">Interface, textes, boutons — font-sans (par défaut)</p>
            </div>
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2 border-t border-line pt-4">
              <span className="font-display text-[38px] font-semibold tracking-[-0.025em]">Titre de page</span>
              <span className="font-display text-[22px] font-semibold">Section</span>
              <span className="text-[15px] font-semibold">Libellé</span>
              <span className="text-[15px] text-ink-soft">Texte secondaire</span>
              <span className="tabular font-display text-2xl font-semibold">84,20 €</span>
            </div>
          </Demo>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {TONES.map((t) => {
            const s = SWATCH[t.key];
            return (
              <div key={t.key} className="overflow-hidden rounded-3xl border border-line/70 bg-surface shadow-card">
                <div className={cn('relative h-20', s.solid)}>
                  <span className={cn('absolute right-2 bottom-2 size-7 rounded-full ring-2 ring-white/70', s.strong)} title="strong" />
                </div>
                <div className={cn('px-3 py-2', s.soft)}>
                  <p className={cn('text-sm font-bold', s.ink)}>{t.name}</p>
                  <p className={cn('text-[11px] font-medium', s.ink)}>{t.role}</p>
                </div>
                <p className="tabular px-3 py-2 font-mono text-[11px] text-ink-soft">{t.hex}</p>
              </div>
            );
          })}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-6">
          {[
            ['bg-canvas', 'canvas'],
            ['bg-surface', 'surface'],
            ['bg-surface-2', 'surface-2'],
            ['bg-surface-3', 'surface-3'],
            ['bg-line-strong', 'line-strong'],
            ['bg-ink', 'ink'],
          ].map(([cls, name]) => (
            <div key={name} className="flex flex-col gap-1.5">
              <div className={cn('h-14 rounded-2xl border border-line', cls)} />
              <span className="text-center font-mono text-[11px] text-ink-soft">{name}</span>
            </div>
          ))}
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section id="boutons" title="Boutons" icon="👆" className="scroll-mt-20">
        <div className="grid gap-4 lg:grid-cols-2">
          <Demo title="Variantes">
            <div className="flex flex-wrap gap-2.5">
              <Button leftIcon={<Plus />}>Primaire</Button>
              <Button variant="secondary">Secondaire</Button>
              <Button variant="soft">Douce</Button>
              <Button variant="outline">Contour</Button>
              <Button variant="ghost">Discrète</Button>
              <Button variant="danger" leftIcon={<Trash2 />}>
                Supprimer
              </Button>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Button tone="basil" leftIcon={<ChefHat />}>
                Cuisiné
              </Button>
              <Button variant="soft" tone="basil">
                Frais
              </Button>
              <Button variant="soft" tone="saffron">
                Bientôt périmé
              </Button>
              <Button variant="soft" tone="blueberry">
                Info
              </Button>
              <Button variant="soft" tone="aubergine">
                Mémoire
              </Button>
            </div>
          </Demo>
          <Demo title="Tailles, états, liens">
            <div className="flex flex-wrap items-center gap-2.5">
              <Button size="sm">Petit</Button>
              <Button size="md">Moyen</Button>
              <Button size="lg" rightIcon={<ArrowRight />}>
                Grand
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Button loading>Génération…</Button>
              <Button disabled variant="outline">
                Désactivé
              </Button>
              <LinkButton to="/recettes" variant="outline" rightIcon={<ArrowRight />}>
                Lien
              </LinkButton>
            </div>
            <Button fullWidth size="lg" leftIcon={<Sparkles />}>
              Générer les menus de la semaine
            </Button>
          </Demo>
          <Demo title="Boutons icônes (aria-label obligatoire)" className="lg:col-span-2">
            <div className="flex flex-wrap items-center gap-2">
              <IconButton aria-label="Modifier" icon={<Pencil />} />
              <IconButton aria-label="Partager" icon={<Share2 />} variant="outline" />
              <IconButton aria-label="Favori" icon={<Heart />} variant="soft" />
              <IconButton aria-label="Ajouter" icon={<Plus />} variant="primary" />
              <IconButton aria-label="Notifications" icon={<Bell />} variant="secondary" badge={3} />
              <IconButton aria-label="Supprimer" icon={<Trash2 />} variant="danger" />
              <IconButton aria-label="Copier" icon={<Copy />} size="sm" />
              <IconButton aria-label="Courses" icon={<ShoppingBasket />} size="lg" variant="soft" tone="basil" />
              <IconButton aria-label="Chargement" icon={<Plus />} loading variant="outline" />
            </div>
          </Demo>
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section id="badges" title="Badges et puces" icon="🏷️" className="scroll-mt-20">
        <div className="grid gap-4 lg:grid-cols-2">
          <Demo title="Badge">
            <div className="flex flex-wrap gap-2">
              <Badge>Neutre</Badge>
              <Badge tone="tomato">Nouveau</Badge>
              <Badge tone="basil" icon={<Leaf />}>
                De saison
              </Badge>
              <Badge tone="saffron" icon="⏰">
                Périme demain
              </Badge>
              <Badge tone="blueberry">Gemini</Badge>
              <Badge tone="aubergine">Batch cooking</Badge>
              <Badge tone="danger">Allergène</Badge>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge variant="solid" tone="tomato">
                −20 %
              </Badge>
              <Badge variant="solid" tone="basil">
                En stock
              </Badge>
              <Badge variant="solid" tone="saffron">
                Promo
              </Badge>
              <Badge variant="outline" tone="blueberry" size="md">
                Contour
              </Badge>
              <Badge variant="solid" size="md" icon={<Flame />}>
                Populaire
              </Badge>
            </div>
          </Demo>
          <Demo title="Puces de filtre (Chip)">
            <div className="flex flex-wrap gap-2">
              {FILTERS.map((f) => (
                <Chip key={f.key} icon={f.icon} count={f.count} selected={filters.includes(f.key)} onClick={() => toggleFilter(f.key)}>
                  {f.label}
                </Chip>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <Chip size="sm" tone="basil" selected>
                Basilic
              </Chip>
              <Chip size="sm" tone="aubergine" selected>
                Aubergine
              </Chip>
              <Chip size="sm" onRemove={() => toast('Puce retirée')}>
                Avec suppression
              </Chip>
            </div>
          </Demo>
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section id="formulaires" title="Formulaires" icon="✍️" className="scroll-mt-20">
        <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
          <Demo title="Champs">
            <Field label="Nom du foyer" hint="Visible par tous les membres." required>
              <Input placeholder="Famille Martin" defaultValue="Famille Démo" />
            </Field>
            <Field label="Budget de la semaine" error={Number(budget) <= 0 ? 'Indiquez un montant positif.' : undefined}>
              <Input type="number" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} rightSlot={<span className="pr-2">€</span>} />
            </Field>
            <Field label="Source de prix" optional>
              <Select
                defaultValue="drive"
                options={[
                  { value: 'drive', label: 'Leclerc Drive' },
                  { value: 'magasin', label: 'Leclerc magasin' },
                ]}
              />
            </Field>
            <Field label="Consignes pour Gemini" hint="Ex. « pas de poisson le lundi »." optional>
              <Textarea placeholder="Vos habitudes, contraintes…" />
            </Field>
          </Demo>
          <div className="flex min-w-0 flex-col gap-4">
            <Demo title="Recherche et mots-clés">
              <SearchInput value={search} onChange={setSearch} placeholder="Rechercher une recette, un produit…" />
              <Field label="Adore">
                <TagInput value={likes} onChange={setLikes} tone="basil" tagIcon="😋" placeholder="Ajouter un aliment…" suggestions={['Chocolat', 'Pâtes', 'Poulet', 'Fraises', 'Riz']} />
              </Field>
              <Field label="N’aime pas">
                <TagInput value={dislikes} onChange={setDislikes} tone="tomato" tagIcon="🙅" placeholder="Ajouter un aliment…" />
              </Field>
            </Demo>
            <Demo title="Compteurs, interrupteurs, cases">
              <div className="flex flex-wrap items-center gap-4">
                <NumberStepper aria-label="Nombre de personnes" value={persons} onChange={setPersons} min={1} max={12} suffix={(v) => (v > 1 ? 'personnes' : 'personne')} />
                <NumberStepper aria-label="Portions" value={servings} onChange={setServings} min={1} max={20} size="sm" />
                <NumberStepper aria-label="Quantité" value={qty} onChange={setQty} min={0.5} step={0.5} size="lg" suffix="kg" />
              </div>
              <div className="divide-y divide-line">
                <Switch checked={notify} onChange={setNotify} label="Alertes DLC" description="Prévenir 2 jours avant la date limite." />
                <Switch checked={leftovers} onChange={setLeftovers} label="Prévoir des restes" tone="tomato" />
              </div>
              <div className="flex flex-col">
                {['Lait demi-écrémé', 'Pâtes penne', 'Tomates cerises'].map((label, i) => (
                  <Checkbox
                    key={label}
                    shape="round"
                    size="lg"
                    label={label}
                    description={i === 0 ? '2 × 1 L · rayon crèmerie' : undefined}
                    checked={checks[i]}
                    onChange={(v) => setChecks((c) => c.map((x, j) => (j === i ? v : x)))}
                  />
                ))}
                <Checkbox label="Case carrée (partielle)" indeterminate checked={false} onChange={() => undefined} />
              </div>
              <div className="flex flex-wrap gap-3">
                <SegmentedControl
                  aria-label="Affichage"
                  value={view}
                  onChange={setView}
                  options={[
                    { value: 'grille', label: 'Grille' },
                    { value: 'liste', label: 'Liste' },
                  ]}
                />
                <SegmentedControl
                  aria-label="Créneau"
                  size="sm"
                  value={slot}
                  onChange={setSlot}
                  options={[
                    { value: 'midi', label: 'Midi', icon: <span aria-hidden="true">☀️</span> },
                    { value: 'soir', label: 'Soir', icon: <span aria-hidden="true">🌙</span> },
                  ]}
                />
              </div>
            </Demo>
          </div>
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section id="navigation" title="Navigation" icon="🧭" className="scroll-mt-20">
        <div className="grid gap-4 lg:grid-cols-2">
          <Demo title="Onglets">
            <Tabs
              id="demo-tabs"
              aria-label="Origine des recettes"
              value={tab}
              onChange={setTab}
              items={[
                { value: 'toutes', label: 'Toutes', count: 42 },
                { value: 'famille', label: 'De famille', icon: <Heart />, count: 30 },
                { value: 'gemini', label: 'Suggestions', icon: <Sparkles />, count: 12 },
              ]}
            />
            <TabPanel tabsId="demo-tabs" value={tab} active className="rounded-2xl bg-surface-2 p-4 text-sm text-ink-soft">
              Contenu de l’onglet « {tab} ».
            </TabPanel>
            <Tabs
              variant="pills"
              aria-label="Période"
              value={pillTab}
              onChange={setPillTab}
              items={[
                { value: 'semaine', label: 'Semaine' },
                { value: 'mois', label: 'Mois' },
                { value: 'annee', label: 'Année' },
              ]}
            />
          </Demo>
          <Demo title="Semaine">
            <WeekNav monday={monday} onChange={setMonday} />
            <p className="text-sm text-ink-soft">
              Lundi sélectionné : <strong className="text-ink">{formatDateFr(monday, 'long')}</strong>
            </p>
          </Demo>
          <Demo title="En-tête de page" className="lg:col-span-2">
            <div className="rounded-3xl border border-dashed border-line-strong p-4 sm:p-6">
              <PageHeader
                eyebrow="Semaine 1"
                title="Menus de la semaine"
                subtitle={`${formatWeekRange(mondayOf(today))} · 14 repas · 4 personnes`}
                emoji="🗓️"
                back="/design"
                actions={
                  <>
                    <Button variant="outline" leftIcon={<Share2 />}>
                      Partager
                    </Button>
                    <Button leftIcon={<Sparkles />}>Générer</Button>
                  </>
                }
                className="mb-0 sm:mb-0"
              />
            </div>
          </Demo>
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section
        id="cartes"
        title="Cartes et listes"
        icon="🗂️"
        className="scroll-mt-20"
        action={
          <LinkButton to="/recettes" variant="ghost" size="sm" rightIcon={<ArrowRight />}>
            Tout voir
          </LinkButton>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {DISHES.slice(0, 3).map((dish, i) => (
            <CardLink key={dish} to="/design" padding="none" className="overflow-hidden">
              <div className="relative aspect-[4/3]">
                <FoodVisual seed={dish} size="fill" />
                <div className="absolute top-3 left-3 flex gap-1.5">
                  {i === 0 && (
                    <Badge variant="solid" tone="tomato">
                      De famille
                    </Badge>
                  )}
                  {i === 2 && (
                    <Badge variant="solid" tone="blueberry">
                      Gemini
                    </Badge>
                  )}
                </div>
                <MinutesBadge minutes={[75, 25, 40][i]} variant="surface" className="absolute right-3 bottom-3" />
              </div>
              <div className="p-4">
                <h3 className="font-display text-lg leading-snug font-semibold">{dish}</h3>
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-[13px] text-ink-soft">{pluralize([6, 4, 4][i], 'personne')}</span>
                  <Price cents={[1240, 680, 920][i]} per="/repas" />
                </div>
              </div>
            </CardLink>
          ))}
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader
              action={
                <DropdownMenu
                  label="Actions"
                  items={[{ label: 'Modifier', icon: <Pencil />, onSelect: () => toast('Modifier') }, 'separator', { label: 'Supprimer', icon: <Trash2 />, tone: 'danger', onSelect: () => toast('Supprimer') }]}
                />
              }
            >
              <CardTitle icon="🛒">Carte standard</CardTitle>
              <CardDescription>En-tête, contenu, pied et menu d’actions.</CardDescription>
            </CardHeader>
            <CardContent>
              <ProgressBar value={0.62} label="Liste cochée" valueLabel="18 / 29" tone="basil" />
            </CardContent>
            <CardFooter>
              <Button size="sm" variant="soft">
                Ouvrir
              </Button>
              <Button size="sm" variant="ghost">
                Plus tard
              </Button>
            </CardFooter>
          </Card>
          <Card variant="tinted" tone="saffron">
            <CardTitle icon="⏰">À consommer vite</CardTitle>
            <CardDescription>3 produits périment dans les 2 jours.</CardDescription>
            <div className="mt-4 flex -space-x-2">
              {['Yaourts', 'Poulet', 'Jambon'].map((p) => (
                <FoodVisual key={p} seed={p} size="sm" rounded="full" className="ring-2 ring-saffron-soft" />
              ))}
            </div>
          </Card>
          <Card variant="soft" padding="sm">
            <ListItem leading={<FoodVisual seed="Lait demi-écrémé" size="sm" />} title="Lait demi-écrémé" subtitle="2 × 1 L · crèmerie" trailing={<Price cents={198} size="sm" />} divider />
            <ListItem leading={<FoodVisual seed="Penne" size="sm" />} title="Penne rigate" subtitle="500 g · épicerie" trailing={<Price cents={89} size="sm" />} onClick={() => toast('Ligne cliquée')} divider />
            <ListItem leading={<Avatar name="Léa" emoji="🦊" size="md" />} title="Léa" subtitle="9 ans · sans champignons" to="/design" muted />
          </Card>
        </div>
        <Divider label="ou" className="my-6" />
        <Divider dashed />
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section id="donnees" title="Données et budget" icon="📊" className="scroll-mt-20">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <Demo title="Jauge de budget">
            <BudgetGauge label="Estimé" valueCents={8420} budgetCents={12000} markerCents={11000} markerLabel="Conseillé" />
          </Demo>
          <Demo title="Presque au plafond">
            <BudgetGauge label="Prévu" valueCents={9840} budgetCents={12000} previewCents={1200} />
          </Demo>
          <Demo title="Dépassement (anneau)">
            <BudgetGauge label="Dépensé" valueCents={13450} budgetCents={12000} variant="ring" size="sm" />
          </Demo>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile icon={<Wallet />} label="Coût moyen par repas" value={formatEuros(312)} trend={{ label: '−8 %', direction: 'down', positive: true }} />
          <StatTile icon={<Utensils />} label="Repas cuisinés" value="11/14" tone="basil" hint="cette semaine" />
          <StatTile icon={<PiggyBank />} label="Économisé" value={formatEuros(2350, { compact: true })} tone="saffron" trend={{ label: '+3', direction: 'up', positive: true }} />
          <StatTile icon="🔥" label="Apport moyen" value={formatKcal(2150)} tone="aubergine" trend={{ label: 'stable', direction: 'flat' }} />
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Demo title="Anneaux et barres">
            <div className="flex flex-wrap items-center gap-5">
              <RingProgress value={5 / 7} aria-label="Repas planifiés">
                5/7
              </RingProgress>
              <RingProgress value={0.92} size={64} tone="auto" aria-label="Budget utilisé" />
              <RingProgress value={0.3} size={40} tone="blueberry" aria-label="Progression" />
              <RingProgress value={1} size={56} tone="tomato" aria-label="Terminé">
                <span className="text-lg">✓</span>
              </RingProgress>
            </div>
            <ProgressBar value={0.45} tone="auto" label="Budget utilisé" />
            <ProgressBar value={0.88} tone="auto" label="Presque au plafond" size="md" />
            <ProgressBar value={1.12} tone="auto" label="Dépassement" valueLabel="112 %" />
          </Demo>
          <Demo title="Prix et durées">
            <div className="flex flex-wrap items-baseline gap-5">
              <Price cents={8420} size="xl" />
              <Price cents={1250} size="lg" per="/pers." />
              <Price cents={299} previousCents={359} tone="tomato" />
              <Price cents={12000} compact size="lg" />
              <Price cents={null} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <MinutesBadge minutes={20} />
              <MinutesBadge minutes={45} />
              <MinutesBadge minutes={75} size="md" />
              <MinutesBadge minutes={25} variant="plain" />
            </div>
          </Demo>
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section id="visuels" title="Visuels de repli" icon="🖼️" description="FoodVisual : dégradé déterministe + emoji deviné depuis le nom (lib/visual.ts)." className="scroll-mt-20">
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          {DISHES.map((dish) => (
            <figure key={dish} className="flex min-w-0 flex-col gap-2">
              <div className="aspect-square overflow-hidden rounded-3xl">
                <FoodVisual seed={dish} size="fill" />
              </div>
              <figcaption className="truncate text-center text-xs font-semibold text-ink-soft">{dish}</figcaption>
            </figure>
          ))}
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Demo title="Tailles">
            <div className="flex flex-wrap items-end gap-3">
              <FoodVisual seed="Pomme" size="xs" />
              <FoodVisual seed="Baguette" size="sm" />
              <FoodVisual seed="Fromage" size="md" />
              <FoodVisual seed="Gâteau au chocolat" size="lg" />
            </div>
          </Demo>
          <Demo title="Avatars">
            <div className="flex flex-wrap items-center gap-3">
              <Avatar name="Alex Martin" size="xl" />
              <Avatar name="Léa" emoji="🦊" size="lg" />
              <Avatar name="Paul" color="#FDE9E3" size="md" />
              <Avatar name="Zoé" size="sm" />
              <Avatar name="Tom" size="xs" />
              <Avatar name="Absent" size="md" dimmed />
              <div className="flex -space-x-2">
                {['Alex', 'Léa', 'Paul', 'Zoé'].map((n) => (
                  <Avatar key={n} name={n} size="sm" ring />
                ))}
              </div>
            </div>
          </Demo>
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section id="superpositions" title="Superpositions" icon="🪟" description="Dialogues (bottom sheet sur mobile), panneau, confirmation, menu, info-bulle, toasts." className="scroll-mt-20">
        <Card>
          <div className="flex flex-wrap gap-2.5">
            <Button variant="outline" onClick={() => setDialogOpen(true)}>
              Dialogue
            </Button>
            <Button variant="outline" onClick={() => setFormDialogOpen(true)}>
              Dialogue avec formulaire
            </Button>
            <Button variant="outline" onClick={() => setSheetOpen(true)}>
              Panneau latéral
            </Button>
            <Button variant="outline" onClick={() => setConfirmOpen(true)}>
              ConfirmDialog
            </Button>
            <Button
              variant="outline"
              onClick={async () => {
                const ok = await confirm({ title: 'Supprimer la recette ?', description: 'Elle disparaîtra aussi de l’historique. Action définitive.', confirmLabel: 'Supprimer', emoji: '🗑️' });
                toast(ok ? 'Recette supprimée' : 'Suppression annulée');
              }}
            >
              useConfirm()
            </Button>
            <DropdownMenu
              trigger={
                <Button variant="outline" rightIcon={<span aria-hidden="true">▾</span>}>
                  Menu déroulant
                </Button>
              }
              align="start"
              label="Actions du repas"
              items={[
                { heading: 'Ce repas' },
                { label: 'Marquer comme cuisiné', icon: <ChefHat />, onSelect: () => toast.success('Bon appétit !') },
                { label: 'Reporter à demain', icon: <CalendarDays />, onSelect: () => toast('Repas reporté') },
                { label: 'Autre idée', icon: <Sparkles />, hint: 'Gemini', onSelect: () => toast('Nouvelle idée…') },
                'separator',
                { label: 'Pas cuisiné, annuler', icon: <Trash2 />, tone: 'danger', onSelect: () => toast('Repas annulé') },
              ]}
            />
            <Tooltip content="Prix au kilo calculé depuis la contenance">
              <Button variant="ghost">Info-bulle</Button>
            </Tooltip>
          </div>
          <div className="mt-4 flex flex-wrap gap-2.5 border-t border-line pt-4">
            <Button size="sm" variant="soft" tone="basil" onClick={() => toast.success('Liste enregistrée')}>
              Toast succès
            </Button>
            <Button size="sm" variant="soft" onClick={() => toast.error('Connexion impossible. Vérifiez votre réseau.')}>
              Toast erreur
            </Button>
            <Button size="sm" variant="soft" tone="saffron" onClick={() => toast.warning('Budget presque atteint')}>
              Toast alerte
            </Button>
            <Button size="sm" variant="soft" tone="blueberry" onClick={() => toast('3 articles ajoutés à la liste')}>
              Toast simple
            </Button>
          </div>
        </Card>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section id="etats" title="États" icon="🫙" className="scroll-mt-20">
        <div className="grid gap-4 lg:grid-cols-2">
          <Card padding="none">
            <EmptyState
              emoji="📖"
              stickers={['🥕', '🧀']}
              title="Aucune recette pour l’instant"
              description="Dictez votre premier plat au micro ou ajoutez-le à la main : Kourses s’en souviendra."
              action={<Button leftIcon={<Plus />}>Ajouter une recette</Button>}
              secondaryAction={<Button variant="ghost">Importer</Button>}
            />
          </Card>
          <div className="flex min-w-0 flex-col gap-4">
            <Card padding="none">
              <EmptyState size="sm" emoji="🧺" tone="basil" title="Liste vide" description="Générez-la depuis les menus de la semaine." />
            </Card>
            <Demo title="Chargement">
              <div className="flex items-center gap-4 text-tomato">
                <Spinner size="sm" />
                <Spinner />
                <Spinner size="lg" />
              </div>
              <div className="flex items-center gap-3">
                <Skeleton shape="circle" className="size-12" />
                <SkeletonText lines={2} className="flex-1" />
              </div>
            </Demo>
          </div>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <SkeletonCard />
          <SkeletonCard className="hidden sm:block" />
          <SkeletonCard className="hidden sm:block" media={false} />
        </div>
        <Card className="mt-4">
          <p className="mb-4 text-[11px] font-bold tracking-[0.12em] text-ink-soft uppercase">PageLoader (variante inline)</p>
          <PageLoader variant="inline" />
        </Card>
      </Section>

      {/* ------------------------------------------------------------------ */}
      <Section id="format" title="Formats" icon="🔤" description="lib/format.ts et lib/visual.ts : utiliser ces fonctions partout." className="scroll-mt-20">
        <Card padding="none" className="overflow-hidden">
          <dl className="divide-y divide-line text-sm">
            {(
              [
                ['formatEuros(1250)', formatEuros(1250)],
                ['formatEuros(1250, { compact: true })', formatEuros(1250, { compact: true })],
                ['formatEuros(12000, { auto: true })', formatEuros(12000, { auto: true })],
                ['formatMinutes(75)', formatMinutes(75)],
                ['formatDateFr(today, "long")', formatDateFr(today, 'long')],
                ['formatDateFr(today, "short")', formatDateFr(today, 'short')],
                ['relativeDayFr(demain)', relativeDayFr(addDays(today, 1))],
                ['relativeDayFr(+4 j)', relativeDayFr(addDays(today, 4))],
                ['relativeDeadlineFr(+3 j)', relativeDeadlineFr(addDays(today, 3))],
                ['formatWeekRange(lundi)', formatWeekRange(mondayOf(today))],
                ['formatQuantity(1500, "g")', formatQuantity(1500, 'g')],
                ['formatQuantity(0.5, "cas")', formatQuantity(0.5, 'cas')],
                ['pluralize(3, "personne")', pluralize(3, 'personne')],
                ['slotLabel("dinner")', slotLabel('dinner')],
                ['formatKcal(1850)', formatKcal(1850)],
                ['foodEmojiFor("Pâtes au saumon")', foodEmojiFor('Pâtes au saumon')],
                ['gradientFor("Gratin").name', gradientFor('Gratin').name],
              ] as const
            ).map(([code, out]) => (
              <div key={code} className="flex flex-col gap-0.5 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5">
                <dt className="min-w-0 font-mono text-[12.5px] break-all text-ink-soft">{code}</dt>
                <dd className="shrink-0 font-semibold text-ink">{out}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </Section>

      {/* Superpositions */}
      <Dialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        emoji="🍝"
        title="Ce soir, pas de lasagnes ?"
        description="Reportez le repas à un autre jour, ou annulez-le : les ingrédients frais passeront au placard."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialogOpen(false)}>
              Annuler le repas
            </Button>
            <Button
              onClick={() => {
                setDialogOpen(false);
                toast.success('Repas reporté à demain soir');
              }}
            >
              Reporter à demain
            </Button>
          </>
        }
      >
        <div className="flex items-center gap-3 rounded-2xl bg-surface-2 p-3">
          <FoodVisual seed="Lasagnes de la grand-mère" size="sm" />
          <div className="min-w-0">
            <p className="truncate font-semibold">Lasagnes de la grand-mère</p>
            <p className="text-[13px] text-ink-soft">
              Prévu {relativeDayFr(today)} · {slotLabel('dinner')}
            </p>
          </div>
        </div>
      </Dialog>
      <Dialog
        open={formDialogOpen}
        onClose={() => setFormDialogOpen(false)}
        title="Nouvel article"
        description="Ajouté à la liste de courses de la semaine."
        footer={
          <>
            <Button variant="ghost" onClick={() => setFormDialogOpen(false)}>
              Annuler
            </Button>
            <Button onClick={() => setFormDialogOpen(false)}>Ajouter</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label="Article">
            <Input placeholder="Ex. ampoules, liquide vaisselle…" data-autofocus="true" />
          </Field>
          <Field label="Quantité">
            <NumberStepper aria-label="Quantité" value={persons} onChange={setPersons} min={1} />
          </Field>
          <Field label="Note" optional>
            <Textarea rows={2} placeholder="Marque, format…" />
          </Field>
        </div>
      </Dialog>
      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Filtres"
        description="Affinez les recettes proposées."
        footer={
          <>
            <Button variant="ghost" onClick={() => setFilters([])}>
              Réinitialiser
            </Button>
            <Button className="flex-1" onClick={() => setSheetOpen(false)}>
              Voir 18 recettes
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          <Field label="Temps maximum">
            <SegmentedControl
              aria-label="Temps maximum"
              fullWidth
              value={maxTime}
              onChange={setMaxTime}
              options={[
                { value: '15', label: '15 min' },
                { value: '30', label: '30 min' },
                { value: '60', label: '1 h' },
              ]}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <Chip key={f.key} icon={f.icon} selected={filters.includes(f.key)} onClick={() => toggleFilter(f.key)}>
                {f.label}
              </Chip>
            ))}
          </div>
          <Switch checked={notify} onChange={setNotify} label="Uniquement nos recettes" />
        </div>
      </Sheet>
      <ConfirmDialog
        open={confirmOpen}
        title="Vider la liste de courses ?"
        description="Les 29 articles seront retirés. Les articles cochés restent dans l’historique."
        confirmLabel="Vider la liste"
        emoji="🧺"
        onConfirm={() => {
          setConfirmOpen(false);
          toast.success('Liste vidée');
        }}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
