import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Mic, Plus, RefreshCw, Sparkles } from 'lucide-react';
import type { MemoryCategory, MemoryFactDto, MemoryFactSuggestion, PersonDto } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { usePersons } from '@/api/queries/household';
import { useCreateFact, useDeleteFact, useDismissSuggestions, useMemoryFacts, useSuggestFacts, useUpdateFact } from '@/api/queries/memory';
import { Button, Card, Chip, EmptyState, PageHeader, Section, Skeleton, useConfirm } from '@/components/ui';
import { FactDictation } from '@/features/memory/FactDictation';
import { FactEditorDialog, type FactDraft } from '@/features/memory/FactEditorDialog';
import { FactGroup } from '@/features/memory/FactGroup';
import { MemoryHero } from '@/features/memory/MemoryHero';
import { CATEGORIES } from '@/features/memory/meta';
import { SuggestionsPanel } from '@/features/memory/SuggestionsPanel';

interface EditorState {
  open: boolean;
  fact: MemoryFactDto | null;
  draft: FactDraft | null;
  /** Proposition ajustée : retirée de la liste une fois enregistrée. */
  suggestion: MemoryFactSuggestion | null;
}

const CLOSED_EDITOR: EditorState = { open: false, fact: null, draft: null, suggestion: null };

/** Page « Ce que Kourses sait de vous » : faits du foyer transmis à l'assistant, par personne. */
export default function MemoryPage() {
  const facts = useMemoryFacts();
  const persons = usePersons();
  const update = useUpdateFact();
  const remove = useDeleteFact();
  const create = useCreateFact();
  const suggest = useSuggestFacts();
  const dismiss = useDismissSuggestions();
  const confirm = useConfirm();

  const [editor, setEditor] = useState<EditorState>(CLOSED_EDITOR);
  const [dictating, setDictating] = useState(false);
  const [category, setCategory] = useState<MemoryCategory | null>(null);
  const [suggestions, setSuggestions] = useState<MemoryFactSuggestion[] | null>(null);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [pendingText, setPendingText] = useState<string | null>(null);

  const all = useMemo(() => facts.data ?? [], [facts.data]);
  const people = useMemo(() => persons.data ?? [], [persons.data]);
  const shown = useMemo(() => (category ? all.filter((f) => f.category === category) : all), [all, category]);

  /** Groupes : personnes (ordre du foyer ; désactivées seulement si elles ont des faits), puis tout le foyer. */
  const groups = useMemo(() => {
    const byPerson = new Map<string, MemoryFactDto[]>();
    const household: MemoryFactDto[] = [];
    for (const f of shown) {
      if (f.personId && people.some((p) => p.id === f.personId)) byPerson.set(f.personId, [...(byPerson.get(f.personId) ?? []), f]);
      else household.push(f);
    }
    const list: { person: PersonDto | null; facts: MemoryFactDto[] }[] = [];
    for (const p of people) {
      const own = byPerson.get(p.id) ?? [];
      // Sans filtre, une personne active sans fait reste visible (invitation à compléter).
      if (own.length || (p.isActive && !category)) list.push({ person: p, facts: own });
    }
    if (household.length || !category) list.push({ person: null, facts: household });
    return list;
  }, [shown, people, category]);

  const counts = useMemo(() => {
    const c = new Map<MemoryCategory, number>();
    for (const f of all) c.set(f.category, (c.get(f.category) ?? 0) + 1);
    return c;
  }, [all]);

  // ------------------------------------------------------------------ actions

  const openAdd = (person: PersonDto | null = null) => setEditor({ open: true, fact: null, draft: { personId: person?.id ?? null, category }, suggestion: null });
  const openEdit = (fact: MemoryFactDto) => setEditor({ open: true, fact, draft: null, suggestion: null });

  const toggle = (fact: MemoryFactDto, active: boolean) => {
    update.mutate(
      { id: fact.id, patch: { active } },
      {
        onSuccess: () => toast.success(active ? 'Fait transmis à l’assistant' : 'Fait mis en pause\u00A0: l’assistant l’ignorera.'),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  const del = async (fact: MemoryFactDto) => {
    const ok = await confirm({
      title: 'Supprimer ce fait\u00A0?',
      description: `«\u00A0${fact.text}\u00A0» sera oublié et ne sera plus proposé. Pour le garder sans l’envoyer à l’assistant, mettez-le plutôt en pause.`,
      confirmLabel: 'Supprimer',
      emoji: '🗑️',
    });
    if (!ok) return;
    remove.mutate(fact.id, {
      onSuccess: () => toast.success('Fait supprimé'),
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  const askSuggestions = () => {
    setSuggestOpen(true);
    suggest.mutate(undefined, {
      onSuccess: (list) => setSuggestions(list),
      onError: (err) => {
        toast.error(errorMessage(err));
        setSuggestions((s) => s ?? []);
      },
    });
  };

  const dropSuggestion = (text: string) => setSuggestions((list) => (list ? list.filter((s) => s.text !== text) : list));

  const accept = (s: MemoryFactSuggestion) => {
    setPendingText(s.text);
    create.mutate(
      { text: s.text, personId: s.personId, category: s.category, source: s.source },
      {
        onSuccess: () => {
          dropSuggestion(s.text);
          toast.success('C’est noté\u00A0: Kourses s’en souviendra.');
        },
        onError: (err) => toast.error(errorMessage(err)),
        onSettled: () => setPendingText(null),
      },
    );
  };

  const refuse = (s: MemoryFactSuggestion) => {
    setPendingText(s.text);
    dismiss.mutate([s.text], {
      onSuccess: () => dropSuggestion(s.text),
      onError: (err) => toast.error(errorMessage(err)),
      onSettled: () => setPendingText(null),
    });
  };

  const refuseAll = () => {
    const texts = (suggestions ?? []).map((s) => s.text);
    if (!texts.length) return;
    dismiss.mutate(texts, {
      onSuccess: () => {
        setSuggestions([]);
        toast.success('Propositions écartées\u00A0: elles ne reviendront pas.');
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  const adjust = (s: MemoryFactSuggestion) => setEditor({ open: true, fact: null, draft: { text: s.text, personId: s.personId, category: s.category, source: s.source }, suggestion: s });

  // ------------------------------------------------------------------ rendu

  const loading = facts.isPending || persons.isPending;
  const error = facts.error ?? persons.error;

  return (
    <>
      <PageHeader title="Ce que Kourses sait de vous" emoji="🧠" subtitle="Goûts, habitudes et contraintes du foyer, à relire et corriger à tout moment." />

      {loading ? (
        <MemorySkeleton />
      ) : error ? (
        <Card variant="soft">
          <EmptyState
            size="sm"
            emoji="📡"
            title="Mémoire injoignable"
            description={errorMessage(error)}
            action={
              <Button
                variant="outline"
                leftIcon={<RefreshCw />}
                onClick={() => {
                  void facts.refetch();
                  void persons.refetch();
                }}
              >
                Réessayer
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          <MemoryHero facts={all} onAdd={() => openAdd()} onDictate={() => setDictating(true)} onSuggest={askSuggestions} suggesting={suggest.isPending} />

          {suggestOpen && (
            <SuggestionsPanel
              suggestions={suggestions}
              loading={suggest.isPending}
              persons={people}
              pendingText={pendingText}
              onAccept={accept}
              onAdjust={adjust}
              onDismiss={refuse}
              onDismissAll={refuseAll}
              onRefresh={askSuggestions}
              onClose={() => setSuggestOpen(false)}
            />
          )}

          {all.length === 0 ? (
            <Card variant="tinted" tone="aubergine">
              <EmptyState
                emoji="📓"
                stickers={['🧠', '✨']}
                tone="aubergine"
                title="Le carnet est encore vierge"
                description="Dites à Kourses ce qui compte chez vous&nbsp;: «&nbsp;Léa ne mange pas de champignons&nbsp;», «&nbsp;le vendredi, c’est pizza maison&nbsp;», «&nbsp;pas plus de 20 minutes le mercredi&nbsp;». L’assistant en tiendra compte à chaque menu."
                action={
                  <Button size="lg" leftIcon={<Plus />} onClick={() => openAdd()}>
                    Retenir un premier fait
                  </Button>
                }
                secondaryAction={
                  <Button size="lg" variant="outline" leftIcon={<Mic />} onClick={() => setDictating(true)}>
                    Le dicter
                  </Button>
                }
              />
            </Card>
          ) : (
            <Section
              title="Par personne"
              icon="👨‍👩‍👧"
              description="Mettez un fait en pause pour le garder sans le transmettre à l’assistant."
              action={
                <span className="hidden sm:block">
                  <Button variant="ghost" size="sm" leftIcon={<Sparkles />} onClick={askSuggestions} loading={suggest.isPending}>
                    Suggestions
                  </Button>
                </span>
              }
            >
              <div className="no-scrollbar -mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Filtrer par catégorie">
                <Chip size="sm" selected={category === null} onClick={() => setCategory(null)} count={all.length}>
                  Toutes
                </Chip>
                {CATEGORIES.filter((c) => counts.get(c.value)).map((c) => (
                  <Chip
                    key={c.value}
                    size="sm"
                    selected={category === c.value}
                    onClick={() => setCategory(category === c.value ? null : c.value)}
                    icon={<span aria-hidden="true">{c.emoji}</span>}
                    count={counts.get(c.value)}
                  >
                    {c.plural}
                  </Chip>
                ))}
              </div>

              <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
                {groups.map((g) => (
                  <FactGroup key={g.person?.id ?? 'foyer'} person={g.person} facts={g.facts} onAdd={openAdd} onToggle={toggle} onEdit={openEdit} onDelete={(f) => void del(f)} />
                ))}
              </div>
            </Section>
          )}
        </>
      )}

      <FactEditorDialog
        open={editor.open}
        onClose={() => setEditor((e) => ({ ...e, open: false }))}
        persons={people}
        fact={editor.fact}
        draft={editor.draft}
        onSaved={() => {
          if (editor.suggestion) dropSuggestion(editor.suggestion.text);
        }}
      />
      <FactDictation open={dictating} onClose={() => setDictating(false)} persons={people} />
    </>
  );
}

function MemorySkeleton() {
  return (
    <div aria-busy="true" aria-label="Chargement de la mémoire du foyer">
      <Skeleton className="mb-8 h-[230px] w-full rounded-[32px] sm:mb-10" />
      <Skeleton shape="text" className="mb-4 h-6 w-48" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="rounded-3xl border border-line/70 bg-surface p-4">
            <div className="flex items-center gap-3">
              <Skeleton shape="circle" className="size-10" />
              <Skeleton shape="text" className="h-4 w-32" />
            </div>
            {[0, 1].map((j) => (
              <div key={j} className="mt-4 flex gap-3">
                <Skeleton className="size-10 rounded-2xl" />
                <div className="flex flex-1 flex-col gap-2 pt-1">
                  <Skeleton shape="text" className="w-4/5" />
                  <Skeleton shape="text" className="h-3 w-2/5" />
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
