import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Sparkles, X } from 'lucide-react';
import type {
  BoardMode,
  ProposalOperation,
  ProposalRecord,
  SelectedProposalOp,
} from '../../shared/types.js';
import { describeProposalOp } from '../utils/client-helpers.js';
import { splitClientConceptInput } from '../utils/todo-helpers.js';

export interface ProposalBannerProps {
  proposals: ProposalRecord[];
  boardMode?: BoardMode;
  autoExpandTrigger?: string | null;
  onResolve: (
    proposalId: string,
    decision: 'accept' | 'dismiss',
    selectedOps?: SelectedProposalOp[],
  ) => Promise<void>;
}

function buildOverriddenOp(
  op: ProposalOperation,
  editedValue: string,
  boardMode: BoardMode,
): ProposalOperation {
  switch (op.op) {
    case 'set_goal':
      return { ...op, goal: editedValue };
    case 'add_todo': {
      if (boardMode === 'learning' || op.detail || op.mastery) {
        const split = splitClientConceptInput(editedValue);
        return { ...op, text: split.text, detail: split.detail };
      }
      return { ...op, text: editedValue };
    }
    case 'update_todo': {
      if (boardMode === 'learning' || op.detail || op.mastery) {
        const split = splitClientConceptInput(editedValue);
        return { ...op, text: split.text, detail: split.detail };
      }
      return { ...op, text: editedValue };
    }
    case 'add_question':
      return { ...op, text: editedValue };
    case 'update_question':
      return { ...op, text: editedValue };
    case 'add_note':
      return { ...op, text: editedValue };
    case 'update_note':
      return { ...op, text: editedValue };
    case 'create_sub_board':
      return { ...op, title: editedValue };
    default:
      return op;
  }
}

export function ProposalBanner({
  proposals,
  boardMode = 'task',
  autoExpandTrigger,
  onResolve,
}: ProposalBannerProps) {
  const [expanded, setExpanded] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [checkedMap, setCheckedMap] = useState<Record<string, Record<number, boolean>>>({});
  const [editMap, setEditMap] = useState<Record<string, Record<number, string>>>({});
  const [lastTrigger, setLastTrigger] = useState<string | null>(null);

  if (autoExpandTrigger && autoExpandTrigger !== lastTrigger) {
    setLastTrigger(autoExpandTrigger);
    setExpanded(true);
  }

  if (proposals.length === 0) return null;

  const totalOps = proposals.reduce((sum, p) => sum + p.operations.length, 0);
  const firstProposal = proposals[0]!;

  const isOpChecked = (proposalId: string, idx: number): boolean => {
    return checkedMap[proposalId]?.[idx] ?? true;
  };

  const toggleOp = (proposalId: string, idx: number) => {
    setCheckedMap((prev) => ({
      ...prev,
      [proposalId]: {
        ...(prev[proposalId] ?? {}),
        [idx]: !(prev[proposalId]?.[idx] ?? true),
      },
    }));
  };

  const setAllOpsChecked = (proposal: ProposalRecord, value: boolean) => {
    const nextForProposal: Record<number, boolean> = {};
    proposal.operations.forEach((_, idx) => {
      nextForProposal[idx] = value;
    });
    setCheckedMap((prev) => ({
      ...prev,
      [proposal.id]: nextForProposal,
    }));
  };

  const setEditedText = (proposalId: string, idx: number, value: string) => {
    setEditMap((prev) => ({
      ...prev,
      [proposalId]: {
        ...(prev[proposalId] ?? {}),
        [idx]: value,
      },
    }));
  };

  const handleAcceptAll = async (proposal: ProposalRecord) => {
    setBusyId(proposal.id);
    try {
      await onResolve(proposal.id, 'accept');
    } finally {
      setBusyId(null);
    }
  };

  const handleAcceptSelected = async (proposal: ProposalRecord) => {
    const selectedOps: SelectedProposalOp[] = [];
    proposal.operations.forEach((op, idx) => {
      if (!isOpChecked(proposal.id, idx)) return;
      const edited = editMap[proposal.id]?.[idx];
      if (edited !== undefined) {
        selectedOps.push({
          index: idx,
          override: buildOverriddenOp(op, edited, boardMode),
        });
      } else {
        selectedOps.push({ index: idx });
      }
    });
    if (selectedOps.length === 0) return;

    setBusyId(proposal.id);
    try {
      await onResolve(proposal.id, 'accept', selectedOps);
    } finally {
      setBusyId(null);
    }
  };

  const handleDismiss = async (proposal: ProposalRecord) => {
    setBusyId(proposal.id);
    try {
      await onResolve(proposal.id, 'dismiss');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="bb-banner-proposal" aria-label="AI 提案审批">
      <div className="bb-proposal-header">
        <button
          type="button"
          className="bb-proposal-title"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <Sparkles size={13} />
          <span>
            {boardMode === 'learning' ? 'AI 学习复盘' : 'AI 建议'} ({proposals.length} 条提案 / {totalOps} 项变更)
          </span>
        </button>

        {!expanded && proposals.length === 1 && (
          <div className="bb-inline-row" style={{ gap: 4 }}>
            <button
              type="button"
              className="bb-btn bb-btn-primary"
              disabled={busyId !== null}
              onClick={() => void handleAcceptAll(firstProposal)}
            >
              <Check size={12} />
              全部采纳
            </button>
            <button
              type="button"
              className="bb-btn"
              onClick={() => setExpanded(true)}
            >
              逐条处理
            </button>
            <button
              type="button"
              className="bb-btn bb-btn-ghost"
              disabled={busyId !== null}
              onClick={() => void handleDismiss(firstProposal)}
            >
              忽略
            </button>
          </div>
        )}

        {!expanded && proposals.length > 1 && (
          <button type="button" className="bb-btn bb-btn-warn" onClick={() => setExpanded(true)}>
            展开审批
          </button>
        )}
      </div>

      {expanded &&
        proposals.map((proposal) => {
          const selectedCount = proposal.operations.filter((_, idx) =>
            isOpChecked(proposal.id, idx),
          ).length;

          return (
            <div key={proposal.id} className="bb-proposal-card">
              <div className="bb-inline-row" style={{ justifyContent: 'space-between' }}>
                <div className="bb-proposal-summary" style={{ flex: 1 }}>
                  {proposal.summary}
                  <span
                    style={{
                      marginLeft: 6,
                      fontSize: 11,
                      fontWeight: 400,
                      color: 'var(--bb-text-faint)',
                    }}
                  >
                    {proposal.scope === 'project' ? '主黑板' : `子黑板: ${proposal.subBoardSlug}`}
                  </span>
                </div>
                {proposal.operations.length > 1 && (
                  <div className="bb-inline-row" style={{ gap: 2, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="bb-btn bb-btn-ghost"
                      style={{ padding: '1px 5px', fontSize: 11 }}
                      onClick={() => setAllOpsChecked(proposal, true)}
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      className="bb-btn bb-btn-ghost"
                      style={{ padding: '1px 5px', fontSize: 11 }}
                      onClick={() => setAllOpsChecked(proposal, false)}
                    >
                      全不选
                    </button>
                  </div>
                )}
              </div>

              <div className="bb-proposal-ops-scroll">
                {proposal.operations.map((op, idx) => {
                  const desc = describeProposalOp(op, boardMode);
                  const checked = isOpChecked(proposal.id, idx);
                  const editVal = editMap[proposal.id]?.[idx];
                  const currentText = editVal ?? desc.text;

                  return (
                    <div key={idx} className="bb-op-row">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleOp(proposal.id, idx)}
                        style={{ marginTop: 4 }}
                      />
                      <span className={`bb-badge bb-badge-${desc.tone}`}>{desc.badge}</span>
                      {desc.editableField ? (
                        <input
                          type="text"
                          className="bb-input"
                          style={{ padding: '2px 6px', fontSize: 12 }}
                          value={currentText}
                          onChange={(e) => setEditedText(proposal.id, idx, e.target.value)}
                        />
                      ) : (
                        <span style={{ flex: 1, paddingTop: 1, wordBreak: 'break-word' }}>
                          {desc.text}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="bb-inline-row" style={{ justifyContent: 'flex-end', marginTop: 2 }}>
                <button
                  type="button"
                  className="bb-btn bb-btn-ghost"
                  disabled={busyId !== null}
                  onClick={() => void handleDismiss(proposal)}
                >
                  <X size={12} />
                  忽略
                </button>
                <button
                  type="button"
                  className="bb-btn bb-btn-primary"
                  disabled={busyId !== null || selectedCount === 0}
                  onClick={() => void handleAcceptSelected(proposal)}
                >
                  <Check size={12} />
                  采纳所选 ({selectedCount}/{proposal.operations.length})
                </button>
              </div>
            </div>
          );
        })}
    </section>
  );
}
