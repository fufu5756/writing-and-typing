import { useEffect, useRef, useState } from "react";
import { Button } from "../Button";
import { useFeedbackStore } from "./feedbackStore";

function DialogLayer() {
  const dialog = useFeedbackStore((s) => s.dialog);
  const closeDialog = useFeedbackStore((s) => s.closeDialog);
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!dialog) return;
    if (dialog.kind === "prompt") {
      setValue(dialog.options.defaultValue ?? "");
      requestAnimationFrame(() => inputRef.current?.select());
    } else {
      requestAnimationFrame(() => confirmRef.current?.focus());
    }
  }, [dialog]);

  if (!dialog) return null;
  const { options } = dialog;
  const danger = dialog.kind === "confirm" && dialog.options.danger;
  const submit = () => closeDialog(dialog.kind === "prompt" ? value : true);

  return (
    <div
      className="dialog-backdrop"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          closeDialog(dialog.kind === "prompt" ? null : false);
        }
      }}
    >
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
        <h2 id="dialog-title" className="dialog-title">
          {options.title}
        </h2>
        {options.message ? <p className="dialog-message">{options.message}</p> : null}
        {dialog.kind === "prompt" ? (
          <input
            ref={inputRef}
            className="dialog-input"
            value={value}
            placeholder={dialog.options.placeholder}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) submit();
            }}
          />
        ) : null}
        <div className="dialog-actions">
          {dialog.kind === "confirm" && dialog.options.hideCancel ? null : (
            <Button
              variant="ghost"
              onClick={() => closeDialog(dialog.kind === "prompt" ? null : false)}
            >
              {dialog.kind === "confirm" ? (dialog.options.cancelLabel ?? "取消") : "取消"}
            </Button>
          )}
          <Button ref={confirmRef} variant={danger ? "danger" : "primary"} onClick={submit}>
            {options.confirmLabel ?? "确定"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function ToastLayer() {
  const toasts = useFeedbackStore((s) => s.toasts);
  const dismissToast = useFeedbackStore((s) => s.dismissToast);
  if (toasts.length === 0) return null;
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <button
          key={toast.id}
          type="button"
          className={`toast toast-${toast.kind}`}
          onClick={() => dismissToast(toast.id)}
        >
          {toast.message}
        </button>
      ))}
    </div>
  );
}

export function FeedbackHost() {
  return (
    <>
      <DialogLayer />
      <ToastLayer />
    </>
  );
}
