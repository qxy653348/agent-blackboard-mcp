import { useState } from 'react';
import { ChevronDown, ChevronRight, Plus, X } from 'lucide-react';
import type { NoteItem } from '../../shared/types.js';

export interface NotesSectionProps {
  notes: NoteItem[];
  expanded: boolean;
  onToggleExpanded: () => void;
  onAddNote: (text: string) => void;
  onUpdateNote: (index: number, nextText: string) => void;
  onDeleteNote: (index: number) => void;
}

export function NotesSection({
  notes,
  expanded,
  onToggleExpanded,
  onAddNote,
  onUpdateNote,
  onDeleteNote,
}: NotesSectionProps) {
  const [newText, setNewText] = useState('');
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState('');

  const commitAdd = () => {
    const clean = newText.trim();
    if (!clean) return;
    onAddNote(clean);
    setNewText('');
  };

  const commitEdit = () => {
    if (editingIdx === null) return;
    const clean = editingValue.trim();
    if (clean) {
      onUpdateNote(editingIdx, clean);
    }
    setEditingIdx(null);
  };

  return (
    <section className="bb-section">
      <div className="bb-section-header">
        <button
          type="button"
          className="bb-section-label"
          onClick={onToggleExpanded}
        >
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span>NOTES / 约束 ({notes.length})</span>
        </button>
      </div>

      {expanded && (
        <>
          <div className="bb-todo-list">
            {notes.map((note, idx) => {
              const isEditing = editingIdx === idx;
              return (
                <div key={`${note.id}-${idx}`} className="bb-note-row">
                  <span className="bb-note-bullet">•</span>
                  {isEditing ? (
                    <input
                      type="text"
                      className="bb-inline-edit"
                      value={editingValue}
                      autoFocus
                      onChange={(e) => setEditingValue(e.target.value)}
                      onBlur={commitEdit}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitEdit();
                        if (e.key === 'Escape') setEditingIdx(null);
                      }}
                    />
                  ) : (
                    <div
                      className="bb-todo-text"
                      onClick={() => {
                        setEditingIdx(idx);
                        setEditingValue(note.text);
                      }}
                      title="点击编辑"
                    >
                      {note.text}
                    </div>
                  )}
                  {!isEditing && (
                    <div className="bb-row-actions">
                      <button
                        type="button"
                        className="bb-icon-btn bb-icon-btn-sm"
                        title="删除"
                        aria-label="删除约束"
                        onClick={() => onDeleteNote(idx)}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="bb-quick-add">
            <input
              type="text"
              className="bb-quick-add-input"
              placeholder="+ 添加约束或备忘，回车保存..."
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitAdd();
                }
              }}
            />
            {newText.trim().length > 0 && (
              <button
                type="button"
                className="bb-icon-btn bb-icon-btn-sm"
                aria-label="添加约束"
                onClick={commitAdd}
              >
                <Plus size={14} />
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
