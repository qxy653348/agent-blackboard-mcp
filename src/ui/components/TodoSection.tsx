import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Play,
  Plus,
  X,
} from 'lucide-react';
import type { TodoItem } from '../../shared/types.js';

export interface TodoSectionProps {
  todos: TodoItem[];
  isSubBoard: boolean;
  canSendMessage: boolean;
  completedExpanded: boolean;
  onToggleCompletedExpanded: () => void;
  onAddTodo: (text: string) => void;
  onToggleTodo: (index: number) => void;
  onUpdateTodoText: (index: number, nextText: string) => void;
  onMoveTodo: (index: number, direction: -1 | 1) => void;
  onDeleteTodo: (index: number) => void;
  onDispatchTodo: (todo: TodoItem) => void;
  onPromoteTodo?: (todoId: string) => void;
}

export function TodoSection({
  todos,
  isSubBoard,
  canSendMessage,
  completedExpanded,
  onToggleCompletedExpanded,
  onAddTodo,
  onToggleTodo,
  onUpdateTodoText,
  onMoveTodo,
  onDeleteTodo,
  onDispatchTodo,
  onPromoteTodo,
}: TodoSectionProps) {
  const [newText, setNewText] = useState('');
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState('');

  const openEntries = todos
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => !item.done);
  const doneEntries = todos
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => item.done);

  const commitAdd = () => {
    const clean = newText.trim();
    if (!clean) return;
    onAddTodo(clean);
    setNewText('');
  };

  const startEdit = (idx: number, text: string) => {
    setEditingIdx(idx);
    setEditingValue(text);
  };

  const commitEdit = () => {
    if (editingIdx === null) return;
    const clean = editingValue.trim();
    if (clean) {
      onUpdateTodoText(editingIdx, clean);
    }
    setEditingIdx(null);
  };

  const renderRow = (item: TodoItem, idx: number, positionInGroup: number, groupLength: number) => {
    const isEditing = editingIdx === idx;
    return (
      <div key={`${item.id}-${idx}`} className="bb-todo-row">
        <button
          type="button"
          className={`bb-checkbox ${item.done ? 'checked' : ''}`}
          aria-label={item.done ? '标记为未完成' : '标记为已完成'}
          onClick={() => onToggleTodo(idx)}
        >
          {item.done && <Check size={11} strokeWidth={3} />}
        </button>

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
              if (e.altKey && e.key === 'ArrowUp') {
                e.preventDefault();
                commitEdit();
                onMoveTodo(idx, -1);
              }
              if (e.altKey && e.key === 'ArrowDown') {
                e.preventDefault();
                commitEdit();
                onMoveTodo(idx, 1);
              }
            }}
          />
        ) : (
          <div
            className={`bb-todo-text ${item.done ? 'done' : ''}`}
            onClick={() => startEdit(idx, item.text)}
            title="点击编辑"
          >
            {item.text}
          </div>
        )}

        {!isEditing && (
          <div className="bb-row-actions">
            {!item.done && (
              <button
                type="button"
                className="bb-icon-btn bb-icon-btn-sm"
                title={canSendMessage ? '派发给 AI 执行' : '复制该条任务指令'}
                aria-label="派发给 AI"
                onClick={() => onDispatchTodo(item)}
              >
                <Play size={12} />
              </button>
            )}
            {isSubBoard && onPromoteTodo && (
              <button
                type="button"
                className="bb-icon-btn bb-icon-btn-sm"
                title="提升到项目主黑板"
                aria-label="提升到主黑板"
                onClick={() => onPromoteTodo(item.id)}
              >
                <ArrowUpRight size={13} />
              </button>
            )}
            {positionInGroup > 0 && (
              <button
                type="button"
                className="bb-icon-btn bb-icon-btn-sm"
                title="上移"
                aria-label="上移"
                onClick={() => onMoveTodo(idx, -1)}
              >
                <ArrowUp size={12} />
              </button>
            )}
            {positionInGroup < groupLength - 1 && (
              <button
                type="button"
                className="bb-icon-btn bb-icon-btn-sm"
                title="下移"
                aria-label="下移"
                onClick={() => onMoveTodo(idx, 1)}
              >
                <ArrowDown size={12} />
              </button>
            )}
            <button
              type="button"
              className="bb-icon-btn bb-icon-btn-sm"
              title="删除"
              aria-label="删除"
              onClick={() => onDeleteTodo(idx)}
            >
              <X size={12} />
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <section className="bb-section">
      <div className="bb-section-header">
        <span className="bb-section-label">
          TODO ({doneEntries.length}/{todos.length})
        </span>
      </div>

      <div className="bb-todo-list">
        {openEntries.map(({ item, idx }, pos) => renderRow(item, idx, pos, openEntries.length))}
      </div>

      <div className="bb-quick-add">
        <input
          type="text"
          className="bb-quick-add-input"
          placeholder="+ 添加待办，回车保存..."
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
            aria-label="添加待办"
            onClick={commitAdd}
          >
            <Plus size={14} />
          </button>
        )}
      </div>

      {doneEntries.length > 0 && (
        <div style={{ marginTop: 4 }}>
          <button
            type="button"
            className="bb-section-label"
            onClick={onToggleCompletedExpanded}
            style={{ padding: '2px 0' }}
          >
            {completedExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span>已完成 ({doneEntries.length})</span>
          </button>
          {completedExpanded && (
            <div className="bb-todo-list" style={{ marginTop: 4 }}>
              {doneEntries.map(({ item, idx }, pos) =>
                renderRow(item, idx, pos, doneEntries.length),
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
