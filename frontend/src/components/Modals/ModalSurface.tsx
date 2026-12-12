import { useLayoutEffect, useRef, type ReactNode } from "react";

interface ModalSurfaceProps {
  children: ReactNode;
  className: string;
  labelledBy?: string;
  label?: string;
  onClose: () => void;
}

export function ModalSurface({
  children,
  className,
  labelledBy,
  label,
  onClose,
}: ModalSurfaceProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const trigger = document.activeElement;
    dialog.showModal();
    const initial = dialog.querySelector<HTMLElement>("[data-dialog-focus]");
    initial?.focus();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className={className}
      aria-labelledby={labelledBy}
      aria-label={label}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX >= rect.right ||
            event.clientY < rect.top || event.clientY >= rect.bottom) onClose();
      }}
    >
      {children}
    </dialog>
  );
}
