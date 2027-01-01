import React, { useState } from 'react';
import { BarChart3, Plus, X } from 'lucide-react';
import { useApp } from '../store/appStore';

export const PollModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const { activeChatId, createPoll } = useApp();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [multiChoice, setMultiChoice] = useState(false);

  if (!open) return null;

  const validOptions = options.map((o) => o.trim()).filter(Boolean);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!question.trim() || validOptions.length < 2) return;
          await createPoll(activeChatId, {
            question: question.trim(),
            multiChoice,
            options: validOptions.map((text, idx) => ({
              id: `opt-${idx}-${Date.now()}`,
              text,
              votes: [],
            })),
          });
          setQuestion('');
          setOptions(['', '']);
          onClose();
        }}
        className="w-full max-w-md space-y-3 rounded-2xl border border-white/10 bg-[#0d111b] p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-violet-400" />
            <h3 className="text-sm font-bold text-white">Create E2EE Group Poll</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask a question…"
          required
          className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none"
        />

        <div className="space-y-2">
          {options.map((opt, idx) => (
            <input
              key={idx}
              value={opt}
              onChange={(e) =>
                setOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
              }
              placeholder={`Option ${idx + 1}`}
              className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-violet-500 focus:outline-none"
            />
          ))}
          {options.length < 6 && (
            <button
              type="button"
              onClick={() => setOptions((prev) => [...prev, ''])}
              className="inline-flex items-center gap-1 text-xs text-cyan-300 hover:text-cyan-200"
            >
              <Plus className="h-3.5 w-3.5" /> Add option
            </button>
          )}
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={multiChoice}
            onChange={(e) => setMultiChoice(e.target.checked)}
          />
          Allow multiple answers
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-white/10 px-4 py-2 text-xs text-slate-200"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!question.trim() || validOptions.length < 2}
            className="rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            Send Poll
          </button>
        </div>
      </form>
    </div>
  );
};
