import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { CheckCircle2, Info, XCircle } from 'lucide-react';
import { cn } from '../../utils/cn';

type Kind = 'info' | 'success' | 'error';
interface Item {
  id: number;
  message: string;
  kind: Kind;
}

const ToastContext = createContext<{ push: (message: string, kind?: Kind) => void } | null>(null);
let counter = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);

  const push = useCallback((message: string, kind: Kind = 'info') => {
    const id = ++counter;
    setItems((prev) => [...prev.slice(-2), { id, message, kind }]);
    setTimeout(() => setItems((prev) => prev.filter((i) => i.id !== id)), 3200);
  }, []);

  const value = useMemo(() => ({ push }), [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 sm:bottom-6">
        {items.map((item) => (
          <div
            key={item.id}
            role="status"
            className={cn(
              'pointer-events-auto flex max-w-sm items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[13px] shadow-soft animate-rise',
              item.kind === 'error'
                ? 'border-danger/40 bg-danger/15 text-danger'
                : item.kind === 'success'
                  ? 'border-ok/30 bg-ok/10 text-ok'
                  : 'border-line bg-card text-ink',
            )}
          >
            {item.kind === 'success' ? <CheckCircle2 size={15} /> : item.kind === 'error' ? <XCircle size={15} /> : <Info size={15} />}
            <span className="leading-5">{item.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
