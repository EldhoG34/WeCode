import { Bell, Check, MessageSquare, Users, X } from 'lucide-react';
import type { NotificationRecord } from '../shared/types';

export interface ToastItem {
  id: string;
  title: string;
  body: string;
  category?: NotificationRecord['category'] | 'info' | 'success' | 'error';
  invitationId?: string;
  roomId?: string;
  roomCode?: string;
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
  onRespondInvitation?: (invitationId: string, action: 'accept' | 'decline', toastId: string) => void;
  onOpenRoom?: (roomId: string, toastId: string) => void;
}

export function ToastStack({ toasts, onDismiss, onRespondInvitation, onOpenRoom }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed right-4 bottom-4 z-50 flex w-[340px] max-w-[calc(100vw-2rem)] flex-col gap-2.5 pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const Icon =
          toast.category === 'invitation'
            ? Users
            : toast.category === 'mention'
              ? MessageSquare
              : Bell;
        const isError = toast.category === 'error';
        const isSuccess = toast.category === 'success';

        return (
          <div
            key={toast.id}
            className={`pointer-events-auto rounded-xl border p-3.5 shadow-lg transition-all duration-200 ${
              isError
                ? 'border-red-500/30 bg-white dark:bg-[#1A161A]'
                : isSuccess
                  ? 'border-emerald-500/30 bg-white dark:bg-[#141D1B]'
                  : 'border-slate-200 bg-white dark:border-[#2B3445] dark:bg-[#151A23]'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <div
                className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                  isError
                    ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                    : isSuccess
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                }`}
              >
                {isSuccess ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                    {toast.title}
                  </p>
                  <button
                    type="button"
                    onClick={() => onDismiss(toast.id)}
                    className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-slate-200"
                    aria-label="Dismiss notification"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {toast.body}
                </p>

                {toast.invitationId && onRespondInvitation && (
                  <div className="mt-2.5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onRespondInvitation(toast.invitationId!, 'accept', toast.id)}
                      className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => onRespondInvitation(toast.invitationId!, 'decline', toast.id)}
                      className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#2B3445] dark:text-slate-300 dark:hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
                    >
                      Decline
                    </button>
                  </div>
                )}

                {!toast.invitationId && toast.roomId && onOpenRoom && (
                  <button
                    type="button"
                    onClick={() => onOpenRoom(toast.roomId!, toast.id)}
                    className="mt-2 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Open room
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
