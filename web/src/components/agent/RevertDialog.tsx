import { AlertTriangle, Loader2, RotateCcw } from 'lucide-react';
import { useStudioStore, type RevertConflict, type RevertEntity, type RevertPlanItem } from '../../store/studioStore';
import { pitchName } from '../audio-ui/pitch';
import { Button } from '../kit/Button';
import { Modal } from '../kit/Overlay';

function describe(entity: RevertEntity | null | undefined, fallbackKind = 'item') {
  if (!entity || typeof entity !== 'object') return fallbackKind;
  const kind = entity.kind ?? fallbackKind;
  if (kind === 'note' && typeof entity.pitch === 'number') return `note ${pitchName(entity.pitch)}`;
  if (entity.name) return `${kind} “${entity.name}”`;
  return kind;
}

const verbs: Record<RevertPlanItem['action'], string> = { delete: 'Remove', recreate: 'Bring back', restore: 'Restore' };

function planLine(item: RevertPlanItem) {
  if (item.id.startsWith('meta.')) return `Restore session ${item.id.slice(5)}`;
  const entity = item.action === 'restore' ? (item.from as RevertEntity | undefined) : item.entity;
  return `${verbs[item.action]} ${describe(entity ?? null)}`;
}

function summarise(plan: RevertPlanItem[]) {
  const counts = new Map<string, number>();
  for (const p of plan) counts.set(planLine(p), (counts.get(planLine(p)) ?? 0) + 1);
  return [...counts.entries()].map(([line, n]) => (n > 1 ? `${line} ×${n}` : line));
}

function ConflictRow({ c, onOpen }: { c: RevertConflict; onOpen: (txId: string) => void }) {
  const current = (c.current ?? c.after ?? c.before) as RevertEntity | null;
  return (
    <li className="rounded-lg border border-line bg-sunken px-3 py-2 text-sm">
      <div className="text-fg/90">
        {describe(current, c.kind)} — {c.reason}
      </div>
      {c.changedBy.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1 text-xs text-faint">
          by
          {c.changedBy.map((t) => (
            <button key={t.id} className="rounded bg-raised px-1.5 py-0.5 text-fg/80 hover:text-fg" onClick={() => onOpen(t.id)}>
              {t.title} ({t.actor})
            </button>
          ))}
        </div>
      )}
    </li>
  );
}

export function RevertDialog() {
  const d = useStudioStore((s) => s.revertDialog);
  const close = useStudioStore((s) => s.closeRevertDialog);
  const revert = useStudioStore((s) => s.revertTransaction);
  const focusReview = useStudioStore((s) => s.focusReview);
  if (!d) return null;
  const openChange = (txId: string) => {
    close();
    focusReview(txId);
  };
  return (
    <Modal open onClose={close} title={`Revert “${d.title}”`} width={460}>
      <div className="space-y-3 p-4">
        {d.phase === 'loading' && (
          <div className="flex items-center gap-2 text-sm text-faint">
            <Loader2 size={14} className="animate-spin" /> Checking what this revert would change…
          </div>
        )}

        {d.phase === 'plan' && (
          <>
            <p className="text-sm text-fg/80">
              Only this change is undone. Everything done since is kept, and the revert appears as its own change you can audition and
              keep or undo.
            </p>
            {d.plan && d.plan.length > 0 ? (
              <ul className="space-y-1 rounded-lg border border-line bg-sunken px-3 py-2 text-sm text-fg/90">
                {summarise(d.plan).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-faint">Nothing left to undo; it will just be marked reverted.</p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button
                variant="danger"
                icon={<RotateCcw size={13} />}
                onClick={() => {
                  close();
                  void revert(d.txId);
                }}
              >
                Revert
              </Button>
            </div>
          </>
        )}

        {d.phase === 'conflict' && (
          <>
            <div className="flex items-start gap-2 text-sm text-fg/85">
              <AlertTriangle size={15} className="mt-0.5 shrink-0 text-del" />
              <span>
                This change can’t be reverted on its own: parts of it were edited afterwards. Nothing was changed. Revert the later change
                first, or edit those parts directly.
              </span>
            </div>
            <ul className="max-h-72 space-y-1.5 overflow-auto">
              {(d.conflicts ?? []).map((c) => (
                <ConflictRow key={c.id} c={c} onOpen={openChange} />
              ))}
            </ul>
            <div className="flex justify-end">
              <Button variant="ghost" onClick={close}>
                Close
              </Button>
            </div>
          </>
        )}

        {d.phase === 'error' && (
          <>
            <p className="text-sm text-del">{d.error}</p>
            <div className="flex justify-end">
              <Button variant="ghost" onClick={close}>
                Close
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
