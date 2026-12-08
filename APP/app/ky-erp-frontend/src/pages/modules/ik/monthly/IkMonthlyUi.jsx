import React, { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";

export const IkOperationContext = React.createContext(false);

export function Modal({ title, sub = "", size = "", children, onClose, scrollKey = "", footer = null, toolbar = null, resetKey = "" }) {
  const operationBusy = React.useContext(IkOperationContext);
  const bodyRef = useRef(null);
  const dialogRef = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    dialogRef.current?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  const onDialogKey = (event) => {
    if (event.key === "Escape" && !operationBusy) { event.preventDefault(); onClose?.(); return; }
    if (event.key !== "Tab") return;
    const nodes = [...(dialogRef.current?.querySelectorAll("button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex='0']") || [])].filter(node => node.tabIndex >= 0 && !node.matches(":disabled") && node.getClientRects().length && getComputedStyle(node).visibility !== "hidden" && !node.closest("[inert]"));
    if (!nodes.length) { event.preventDefault(); return; }
    if (event.shiftKey && (document.activeElement === nodes[0] || document.activeElement === dialogRef.current)) { event.preventDefault(); nodes.at(-1)?.focus(); }
    else if (!event.shiftKey && (document.activeElement === nodes.at(-1) || document.activeElement === dialogRef.current)) { event.preventDefault(); nodes[0]?.focus(); }
  };
  useEffect(() => {
    if (!scrollKey || !bodyRef.current) return;
    try { bodyRef.current.scrollTop = Math.max(0, Number(window.sessionStorage.getItem(scrollKey)) || 0); }
    catch { bodyRef.current.scrollTop = 0; }
  }, [scrollKey]);
  useEffect(() => {
    if (resetKey && bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [resetKey]);
  return createPortal(
    <div className="modal-bg show" onMouseDown={(event) => { if (!operationBusy && event.target === event.currentTarget) onClose?.(); }}>
      <div ref={dialogRef} tabIndex={-1} onKeyDown={onDialogKey} className={`modal ${size}`} role="dialog" aria-modal="true" aria-label={title} aria-busy={operationBusy}>
        <div className="mh"><div><b>{title}</b>{sub ? <small>{sub}</small> : null}</div><button className="btn" disabled={operationBusy} onClick={onClose}>Kapat</button></div>
        {toolbar && <div className="ik-dialog-toolbar" inert={operationBusy}>{toolbar}</div>}
        <div className="mb" inert={operationBusy} ref={bodyRef} onScroll={(event) => {
          if (!scrollKey) return;
          try { window.sessionStorage.setItem(scrollKey, String(event.currentTarget.scrollTop)); }
          catch { /* Ignore storage-restricted browsers. */ }
        }}>{children}</div>
        {footer && <div className="ik-dialog-fixed-footer" inert={operationBusy}>{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ModalFooter({ actions, onClose }) {
  const operationBusy = React.useContext(IkOperationContext);
  return <div className="mf"><button className="btn" disabled={operationBusy} onClick={onClose}>Vazgeç</button><div className="group">{actions}</div></div>;
}

export function Field({ label, children, wide = false, half = false }) {
  const fieldId = useId();
  const direct = React.isValidElement(children) && ["input","select","textarea"].includes(children.type);
  const id = direct ? (children.props.id || fieldId) : undefined;
  return <div className={wide ? "wide" : half ? "half" : ""}><label htmlFor={id}>{label}</label>{direct ? React.cloneElement(children,{id}) : children}</div>;
}

export function LogTable({ title, rows, onEdit }) {
  return (
    <details className="card ik-pro-log-panel">
      <summary className="ch"><div><b>{title} · {rows.length}</b><span>İşlem geçmişi ve kaynak kayıt kontrolü</span></div><span aria-hidden="true">⌄</span></summary>
      <div className="tw"><table><thead><tr><th>Tarih</th><th>Personel</th><th>Islem</th><th>Aciklama</th><th>Kullanici</th><th>Islem</th></tr></thead><tbody>{rows.map((log, index) => <tr key={log.id || index}><td>{log.createdAt || log.date || "-"}</td><td>{log.personName || "-"}</td><td>{log.actionType || log.action || log.sourceScreen || "-"}</td><td>{log.reason || log.summary || log.description || "-"}</td><td>{log.createdBy || log.userName || "Sistem"}</td><td><button className="btn" onClick={() => onEdit({ ...log, forceDetail: true })}>Detay</button> <button className="btn" onClick={() => onEdit(log)}>Kaydı Düzelt</button></td></tr>)}<EmptyRow show={!rows.length} colSpan={6} text="Log kaydi yok." /></tbody></table></div>
    </details>
  );
}

export function EmptyRow({ show, colSpan, text }) {
  if (!show) return null;
  return <tr><td colSpan={colSpan} style={{ textAlign: "center", color: "var(--muted)" }}>{text}</td></tr>;
}
