import { useEffect, useState } from 'react';

interface ToastMsg { id: number; text: string; action?: { label: string; run: () => void } }

let next = 1;
const listeners = new Set<(t: ToastMsg | null) => void>();

export function toast(text: string, action?: ToastMsg['action']) {
  const t = { id: next++, text, action };
  listeners.forEach(l => l(t));
}

export function Toaster() {
  const [msg, setMsg] = useState<ToastMsg | null>(null);
  useEffect(() => {
    listeners.add(setMsg);
    return () => { listeners.delete(setMsg); };
  }, []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), msg.action ? 5000 : 2500);
    return () => clearTimeout(t);
  }, [msg]);
  // While a message shows at the top, the upload/push banners under the top bar step aside.
  useEffect(() => {
    document.body.classList.toggle('has-toast', !!msg);
  }, [msg]);
  if (!msg) return null;
  // On the dark reel and item screens the bottom is full of buttons, so messages go to the top.
  const top = /^\/(feed|item\/)/.test(location.pathname);
  return (
    <div className={`toast ${top ? 'top' : ''}`} role="status" key={msg.id}>
      <span>{msg.text}</span>
      {msg.action && (
        <button className="toast-action" onClick={() => { msg.action!.run(); setMsg(null); }}>
          {msg.action.label}
        </button>
      )}
    </div>
  );
}
