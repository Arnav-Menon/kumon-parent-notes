import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

const ToastContext = createContext<(msg: string, error?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ msg: string; error: boolean; key: number } | null>(null);
  const show = useCallback((msg: string, error = false) => {
    const key = Date.now();
    setToast({ msg, error, key });
    setTimeout(() => setToast((t) => (t?.key === key ? null : t)), error ? 8000 : 3500);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast && <div role="status" className={`toast${toast.error ? " error" : ""}`}>{toast.msg}</div>}
    </ToastContext.Provider>
  );
}
