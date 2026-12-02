// Finance tab inside a project: quotes, invoices, oficios, payments, receipts with inline CRUD. No
// record has stages: finance asks for a correction, and marks the project complete. RF-FIN-01 to
// RF-FIN-18. Interview 008: expected-vs-uploaded invoices setter in the summary bar.
import { useEffect, useRef, useState } from "react";
import {
  MdOutlineDescription,
  MdReceiptLong,
  MdPayment,
  MdInfoOutline,
  MdWarningAmber,
  MdVisibility,
  MdFolderZip,
  MdAdd,
  MdEdit,
  MdDelete,
  MdCheck,
  MdClose,
  MdFeedback,
  MdTaskAlt,
} from "react-icons/md";

import * as api from "../../../api/client.js";
import { orDash, shortDate } from "../../shared/format.js";
import { FLAG_LABELS } from "../../billing/financeFlags.js";
import { saveBlob } from "../../shared/download.js";
import { zip } from "../../shared/zip.js";
import FilePreview from "../../documents/filePreview.jsx";

import "../../documents/folderBrowser.css";

import "./projectBilling.css";

const MXN = new Intl.NumberFormat("es-MX", {
  style: "currency",
  currency: "MXN",
  maximumFractionDigits: 2,
});

const DIRECTION_LABELS = {
  incoming: "Ingreso",
  outgoing: "Egreso",
};

/** Route kind of each record, as `requestCorrection` takes it. */
const CORRECTION_KINDS = {
  quote: "quotes",
  invoice: "invoices",
  oficio: "oficios",
  payment: "payments",
  receipt: "receipts",
};

function fmtDate(value) {
  if (!value) return null;
  return shortDate(value);
}

/** MIME types the preview can show, as in the Archivos screen. */
const PREVIEWABLE = /^(image\/|application\/pdf$)/;

/** Opens an attachment: PDFs and images in the full-screen preview, anything else downloads. */
function FileButton({ fileId }) {
  const [file, setFile] = useState(null);
  const [error, setError] = useState(null);

  if (!fileId) return null;

  async function handleClick() {
    try {
      const { file: meta } = await api.getFile(fileId);
      setError(null);
      if (PREVIEWABLE.test(meta.mime ?? "")) setFile(meta);
      else saveBlob(await api.downloadFile(fileId), meta.name);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <>
      <button type="button" className="project-billing-download" onClick={handleClick} title="Ver archivo">
        <MdVisibility />
      </button>
      {error ? <span className="project-billing-file-error" role="alert">{error}</span> : null}
      {file ? <FilePreview files={[file]} index={0} onIndex={() => {}} onClose={() => setFile(null)} /> : null}
    </>
  );
}

/** Where each kind of record keeps its attachment, and the folder it gets inside the zip. */
const ATTACHMENTS = [
  { kind: "quotes", folder: "cotizaciones", fileId: (r) => r.fileId },
  { kind: "invoices", folder: "facturas", fileId: (r) => r.fileId },
  { kind: "oficios", folder: "oficios", fileId: (r) => r.stampedFileId },
  { kind: "payments", folder: "pagos", fileId: (r) => r.proofFileId },
  { kind: "receipts", folder: "recibos", fileId: (r) => r.fileId },
];

/** "Corrección solicitada" on a record finance asked to correct, with the note as its tooltip. */
function CorrectionChip({ record }) {
  if (!record.correctionRequestedAt) return null;
  return (
    <span className="project-billing-correction" title={record.correctionNote ?? ""}>
      <MdFeedback /> Corrección solicitada
    </span>
  );
}

/** Finance's "Pedir corrección" button on a record. */
function CorrectionButton({ show, onClick }) {
  if (!show) return null;
  return (
    <button type="button" className="project-billing-sm-btn" onClick={onClick}>
      Pedir corrección
    </button>
  );
}

/** "Descargar todo" for one block; hidden when none of its records has a file. */
function ZipButton({ count, busy, onClick, label = "Descargar todo" }) {
  if (count === 0) return null;
  return (
    <button type="button" className="project-billing-zip-btn" disabled={busy} onClick={onClick} title={`${count} archivo(s) en un .zip`}>
      <MdFolderZip /> {busy ? "Preparando…" : label}
    </button>
  );
}

/** Inline form row for any entity; children are the form fields. */
function InlineForm({ colSpan, saving, onSave, onCancel, children }) {
  return (
    <tr className="project-billing-form-row">
      <td colSpan={colSpan}>
        <div className="project-billing-inline-form">
          {children}
          <div className="project-billing-form-actions">
            <button type="button" className="project-billing-save-btn" disabled={saving} onClick={onSave}>
              <MdCheck /> Guardar
            </button>
            <button type="button" className="project-billing-cancel-btn" disabled={saving} onClick={onCancel}>
              <MdClose /> Cancelar
            </button>
          </div>
        </div>
      </td>
    </tr>
  );
}

/**
 * @param {{ projectId: number, permissions?: string[], editable?: boolean }} props `editable` is
 *   whether the viewer takes part in the project, which is what uploading asks of an area.
 */
function ProjectBilling({ projectId, permissions = [], editable = false }) {
  const [data, setData] = useState(undefined);
  const [providers, setProviders] = useState([]);
  const [folderId, setFolderId] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [actionError, setActionError] = useState(null);
  const errorLine = useRef(null);

  useEffect(() => {
    if (actionError !== null) errorLine.current?.scrollIntoView({ block: "center" });
  }, [actionError]);

  const [zipping, setZipping] = useState(null);
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState(0);

  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [editingExpected, setEditingExpected] = useState(false);
  const [expectedDraft, setExpectedDraft] = useState("");
  const [correcting, setCorrecting] = useState(null);

  const canWrite = permissions.includes("finance.write") || editable;
  const canDecide = permissions.includes("finance.write");
  const canSetExpected = permissions.includes("finance.request");

  useEffect(() => {
    let cancelled = false;

    Promise.all([
      api.getFinanceSummary(projectId),
      api.listProviders({ limit: 200 }),
      api.getProjectFolder(projectId).catch(() => ({ folder: null })),
    ]).then(([summary, provData, folderData]) => {
      if (cancelled) return;
      setData(summary.finance);
      setProviders(provData.providers ?? []);
      setFolderId(folderData.folder?.id ?? null);
      setError(null);
    }).catch((err) => {
      if (!cancelled) setError(err.message);
    });

    return () => { cancelled = true; };
  }, [projectId, version]);

  function reload() {
    setVersion((v) => v + 1);
    setEditing(null);
    setCreating(null);
    setConfirmDelete(null);
    setCorrecting(null);
    setActionError(null);
  }

  function flash(msg) {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3000);
  }

  /** The id of `name` inside `parentId`, matched without case, created when it is missing. */
  async function childFolder(parentId, name) {
    const { folder } = await api.getFolder(parentId);
    const found = (folder.folders ?? []).find((f) => f.name.toLowerCase() === name);
    if (found) return found.id;
    return (await api.createFolder(parentId, name)).folder.id;
  }

  /** Uploads `file` to the project's `finanzas/<subfolder>` and returns its id, or null with no file. */
  async function uploadIfNeeded(file, subfolder) {
    if (!file) return null;
    if (!folderId) throw new Error("El proyecto no tiene carpeta; no se puede adjuntar el archivo.");
    const finance = await childFolder(folderId, "finanzas");
    const target = await childFolder(finance, subfolder);
    const result = await api.smartUpload(target, file);
    return result.file.id;
  }

  async function handleCreateQuote(draft) {
    setSaving(true);
    try {
      const fileId = await uploadIfNeeded(draft._file, "cotizaciones");
      await api.createQuote(projectId, {
        providerId: draft.providerId || undefined,
        entity: draft.entity || undefined,
        amount: Number(draft.amount),
        description: draft.description || undefined,
        fileId: fileId || undefined,
      });
      flash("Cotización registrada");
      reload();
    } catch (err) { setActionError(err.message); }
    finally { setSaving(false); }
  }

  async function handleUpdateQuote(id, draft) {
    setSaving(true);
    try {
      await api.updateQuote(id, {
        providerId: draft.providerId || undefined,
        entity: draft.entity || undefined,
        amount: Number(draft.amount),
        description: draft.description || undefined,
      });
      flash("Cotización actualizada");
      reload();
    } catch (err) { setActionError(err.message); }
    finally { setSaving(false); }
  }

  async function handleCreateInvoice(draft) {
    setSaving(true);
    try {
      const fileId = await uploadIfNeeded(draft._file, "facturas");
      await api.createInvoice(projectId, {
        quoteId: draft.quoteId || undefined,
        providerId: draft.providerId || undefined,
        amount: Number(draft.amount),
        material: draft.material || undefined,
        invoiceFolio: draft.invoiceFolio || undefined,
        fiscalFolio: draft.fiscalFolio || undefined,
        destination: draft.destination || undefined,
        fileId: fileId || undefined,
      });
      flash("Factura registrada");
      reload();
    } catch (err) { setActionError(err.message); }
    finally { setSaving(false); }
  }

  async function handleUpdateInvoice(id, draft) {
    setSaving(true);
    try {
      await api.updateInvoice(id, {
        providerId: draft.providerId || undefined,
        amount: Number(draft.amount),
        material: draft.material || undefined,
        invoiceFolio: draft.invoiceFolio || undefined,
        fiscalFolio: draft.fiscalFolio || undefined,
        destination: draft.destination || undefined,
      });
      flash("Factura actualizada");
      reload();
    } catch (err) { setActionError(err.message); }
    finally { setSaving(false); }
  }

  async function handleCreateOficio(draft) {
    setSaving(true);
    try {
      const fileId = await uploadIfNeeded(draft._file, "oficios");
      await api.createOficio(projectId, {
        folio: draft.folio,
        recipient: draft.recipient || undefined,
        amount: Number(draft.amount),
        note: draft.note || undefined,
        invoiceIds: draft.invoiceIds?.length ? draft.invoiceIds : undefined,
        stampedFileId: fileId || undefined,
      });
      flash("Oficio registrado");
      reload();
    } catch (err) { setActionError(err.message); }
    finally { setSaving(false); }
  }

  async function handleUpdateOficio(id, draft) {
    setSaving(true);
    try {
      await api.updateOficio(id, {
        folio: draft.folio || undefined,
        recipient: draft.recipient || undefined,
        amount: Number(draft.amount),
        note: draft.note || undefined,
      });
      flash("Oficio actualizado");
      reload();
    } catch (err) { setActionError(err.message); }
    finally { setSaving(false); }
  }

  async function handleCreatePayment(draft) {
    setSaving(true);
    try {
      const fileId = await uploadIfNeeded(draft._file, "pagos");
      await api.createPayment(projectId, {
        direction: draft.direction,
        amount: Number(draft.amount),
        oficioId: draft.oficioId || undefined,
        invoiceId: draft.invoiceId || undefined,
        providerId: draft.providerId || undefined,
        paidOn: draft.paidOn || undefined,
        trackingFolio: draft.trackingFolio || undefined,
        proofFileId: fileId || undefined,
        note: draft.note || undefined,
      });
      flash("Pago registrado");
      reload();
    } catch (err) { setActionError(err.message); }
    finally { setSaving(false); }
  }

  async function handleUpdatePayment(id, draft) {
    setSaving(true);
    try {
      await api.updatePayment(id, {
        amount: Number(draft.amount),
        paidOn: draft.paidOn || undefined,
        trackingFolio: draft.trackingFolio || undefined,
        note: draft.note || undefined,
      });
      flash("Pago actualizado");
      reload();
    } catch (err) { setActionError(err.message); }
    finally { setSaving(false); }
  }

  async function handleCreateReceipt(draft) {
    setSaving(true);
    try {
      const fileId = await uploadIfNeeded(draft._file, "recibos");
      await api.createReceipt(projectId, {
        quoteId: draft.quoteId || undefined,
        requester: draft.requester || undefined,
        amount: Number(draft.amount),
        reference: draft.reference || undefined,
        concept: draft.concept || undefined,
        fileId: fileId || undefined,
      });
      flash("Recibo registrado");
      reload();
    } catch (err) { setActionError(err.message); }
    finally { setSaving(false); }
  }

  async function handleUpdateReceipt(id, draft) {
    setSaving(true);
    try {
      await api.updateReceipt(id, {
        requester: draft.requester || undefined,
        amount: Number(draft.amount),
        reference: draft.reference || undefined,
        concept: draft.concept || undefined,
      });
      flash("Recibo actualizado");
      reload();
    } catch (err) { setActionError(err.message); }
    finally { setSaving(false); }
  }

  async function handleRequestCorrection() {
    if (!correcting.note.trim()) return;
    setSaving(true);
    try {
      await api.requestCorrection(CORRECTION_KINDS[correcting.kind], correcting.id, correcting.note.trim());
      flash("Corrección solicitada; se avisó a quien lo subió");
      reload();
    } catch (err) { setActionError(err.message); }
    finally { setSaving(false); }
  }

  async function handleToggleComplete() {
    setSaving(true);
    try {
      await api.setFinanceComplete(projectId, !data.financeCompletedAt);
      flash(data.financeCompletedAt ? "Proyecto reabierto para finanzas" : "Proyecto marcado como completo");
      reload();
    } catch (err) { setActionError(err.message); }
    finally { setSaving(false); }
  }

  async function handleDelete(kind, id) {
    setSaving(true);
    try {
      const fn = { quote: api.deleteQuote, invoice: api.deleteInvoice, oficio: api.deleteOficio, payment: api.deletePayment, receipt: api.deleteReceipt }[kind];
      await fn(id);
      flash("Eliminado");
      reload();
    } catch (err) { setActionError(err.message); }
    finally { setSaving(false); }
  }

  /** The `{ folder, fileId }` pairs of `kinds`, each file once. */
  function attachmentsOf(kinds) {
    const seen = new Set();
    const list = [];
    for (const { kind, folder, fileId } of ATTACHMENTS) {
      if (!kinds.includes(kind)) continue;
      for (const record of data[kind] ?? []) {
        const id = fileId(record);
        if (id && !seen.has(id)) {
          seen.add(id);
          list.push({ folder, fileId: id });
        }
      }
    }
    return list;
  }

  /** Downloads every attachment of `kinds` as one zip, one folder per kind. */
  async function handleDownloadZip(kinds, suffix) {
    setZipping(suffix);
    try {
      const taken = new Set();
      const entries = [];
      for (const { folder, fileId } of attachmentsOf(kinds)) {
        const [{ file }, blob] = await Promise.all([api.getFile(fileId), api.downloadFile(fileId)]);
        const dot = file.name.lastIndexOf(".");
        const stem = dot > 0 ? file.name.slice(0, dot) : file.name;
        const ext = dot > 0 ? file.name.slice(dot) : "";
        let name = `${folder}/${file.name}`;
        for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${folder}/${stem} (${n})${ext}`;
        taken.add(name.toLowerCase());
        entries.push({ name, data: new Uint8Array(await blob.arrayBuffer()) });
      }
      saveBlob(zip(entries), `${data.key ?? `proyecto-${projectId}`}-${suffix}.zip`);
    } catch (err) { setActionError(err.message); }
    finally { setZipping(null); }
  }

  async function handleSetExpected() {
    const count = parseInt(expectedDraft, 10);
    if (isNaN(count) || count < 0) return;
    setSaving(true);
    try {
      await api.requestFinance(projectId, { kind: "invoice", count });
      flash("Facturas esperadas actualizadas");
      setEditingExpected(false);
      reload();
    } catch (err) { setActionError(err.message); }
    finally { setSaving(false); }
  }

  if (data === undefined && error === null) {
    return (
      <section className="project-billing">
        <p className="project-billing-loading">Cargando datos financieros…</p>
      </section>
    );
  }

  if (error) {
    return (
      <section className="project-billing">
        <p className="project-billing-error">{error}</p>
        <button type="button" className="project-billing-retry" onClick={() => { setError(null); reload(); }}>
          Reintentar
        </button>
      </section>
    );
  }

  if (!data) return null;

  const { quotes = [], invoices = [], oficios = [], payments = [], receipts = [] } = data;
  const empty = quotes.length + invoices.length + oficios.length + payments.length + receipts.length === 0;

  return (
    <section className="project-billing">
      <header className="project-billing-header">
        <MdOutlineDescription />
        <h3>Finanzas del proyecto</h3>
        {data.financeCompletedAt ? (
          <span className="project-billing-completed">
            <MdTaskAlt /> Completo desde {fmtDate(data.financeCompletedAt)}
          </span>
        ) : null}
        {canDecide ? (
          <button type="button" className="project-billing-complete-btn" disabled={saving} onClick={handleToggleComplete}>
            {data.financeCompletedAt ? "Reabrir" : "Marcar como completo"}
          </button>
        ) : null}
        <ZipButton
          count={attachmentsOf(ATTACHMENTS.map((a) => a.kind)).length}
          busy={zipping !== null}
          onClick={() => handleDownloadZip(ATTACHMENTS.map((a) => a.kind), "finanzas")}
          label="Descargar todos los archivos"
        />
      </header>

      {notice ? <p className="project-billing-notice-msg">{notice}</p> : null}
      {actionError ? <p className="project-billing-error-msg" role="alert" ref={errorLine}>{actionError}</p> : null}

      {(data.flags ?? []).length > 0 && (
        <div className="project-billing-flags">
          {data.flags.map((flag) => (
            <span key={flag} className="project-billing-flag">
              <MdWarningAmber /> {FLAG_LABELS[flag] ?? flag}
            </span>
          ))}
        </div>
      )}

      <div className="project-billing-summary">
        <span>Facturado: <strong>{MXN.format(data.invoiced ?? 0)}</strong></span>
        <span>
          Facturas: {data.uploadedInvoices ?? 0}
          {data.expectedInvoices != null ? ` / ${data.expectedInvoices}` : ""}
          {canSetExpected && !editingExpected ? (
            <button
              type="button"
              className="project-billing-edit-expected"
              onClick={() => { setExpectedDraft(String(data.expectedInvoices ?? "")); setEditingExpected(true); }}
              title="Cambiar facturas esperadas"
            >
              <MdEdit />
            </button>
          ) : null}
          {editingExpected ? (
            <span className="project-billing-expected-form">
              <input
                type="number"
                min="0"
                value={expectedDraft}
                onChange={(e) => setExpectedDraft(e.target.value)}
                className="project-billing-expected-input"
              />
              <button type="button" className="project-billing-save-btn" disabled={saving} onClick={handleSetExpected}><MdCheck /></button>
              <button type="button" className="project-billing-cancel-btn" disabled={saving} onClick={() => setEditingExpected(false)}><MdClose /></button>
            </span>
          ) : null}
        </span>
        <span>Cotizaciones: {quotes.length}</span>
        <span>Oficios: {oficios.length}</span>
        <span>Pagos: {payments.length}</span>
        <span>Recibos: {receipts.length}</span>
      </div>

      {empty && !creating && (
        <div className="project-billing-notice">
          <MdInfoOutline />
          <div>
            <strong>Sin registros financieros</strong>
            <p>Todavía no se han registrado cotizaciones, facturas ni pagos.</p>
          </div>
        </div>
      )}

      {confirmDelete ? (
        <div className="project-billing-confirm-overlay" onClick={() => setConfirmDelete(null)}>
          <div className="project-billing-confirm-panel" onClick={(e) => e.stopPropagation()}>
            <p>¿Eliminar este registro?</p>
            <div className="project-billing-form-actions">
              <button type="button" className="project-billing-danger-btn" disabled={saving} onClick={() => handleDelete(confirmDelete.kind, confirmDelete.id)}>
                Eliminar
              </button>
              <button type="button" className="project-billing-cancel-btn" disabled={saving} onClick={() => setConfirmDelete(null)}>
                Cancelar
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {correcting ? (
        <div className="project-billing-confirm-overlay" onClick={() => setCorrecting(null)}>
          <div className="project-billing-confirm-panel" onClick={(e) => e.stopPropagation()}>
            <label className="project-billing-field">
              <span>¿Qué hay que corregir?</span>
              <textarea
                className="project-billing-correction-note"
                value={correcting.note}
                onChange={(e) => setCorrecting({ ...correcting, note: e.target.value })}
                autoFocus
              />
            </label>
            <div className="project-billing-form-actions">
              <button type="button" className="project-billing-save-btn" disabled={saving || !correcting.note.trim()} onClick={handleRequestCorrection}>
                Pedir corrección
              </button>
              <button type="button" className="project-billing-cancel-btn" disabled={saving} onClick={() => setCorrecting(null)}>
                Cancelar
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <QuotesBlock
        zipButton={<ZipButton count={attachmentsOf(["quotes"]).length} busy={zipping !== null} onClick={() => handleDownloadZip(["quotes"], "cotizaciones")} />}
        quotes={quotes}
        providers={providers}
        canWrite={canWrite}
        canCorrect={canDecide}
        onCorrect={(id) => setCorrecting({ kind: "quote", id, note: "" })}
        creating={creating}
        editing={editing}
        setEditing={setEditing}
        saving={saving}
        onStartCreate={() => { setCreating("quote"); setEditing(null); }}
        onStartEdit={(q) => { setEditing({ kind: "quote", id: q.id, draft: { providerId: q.providerId ?? "", entity: q.entity ?? "", amount: q.amount, description: q.description ?? "" } }); setCreating(null); }}
        onCreate={handleCreateQuote}
        onUpdate={handleUpdateQuote}
        onDelete={(id) => setConfirmDelete({ kind: "quote", id })}
        onCancel={() => { setCreating(null); setEditing(null); }}
      />

      <InvoicesBlock
        zipButton={<ZipButton count={attachmentsOf(["invoices"]).length} busy={zipping !== null} onClick={() => handleDownloadZip(["invoices"], "facturas")} />}
        invoices={invoices}
        quotes={quotes}
        providers={providers}
        canWrite={canWrite}
        canCorrect={canDecide}
        onCorrect={(id) => setCorrecting({ kind: "invoice", id, note: "" })}
        creating={creating}
        editing={editing}
        setEditing={setEditing}
        saving={saving}
        onStartCreate={() => { setCreating("invoice"); setEditing(null); }}
        onStartEdit={(inv) => { setEditing({ kind: "invoice", id: inv.id, draft: { providerId: inv.providerId ?? "", quoteId: inv.quoteId ?? "", amount: inv.amount, material: inv.material ?? "", invoiceFolio: inv.invoiceFolio ?? "", fiscalFolio: inv.fiscalFolio ?? "", destination: inv.destination ?? "" } }); setCreating(null); }}
        onCreate={handleCreateInvoice}
        onUpdate={handleUpdateInvoice}
        onDelete={(id) => setConfirmDelete({ kind: "invoice", id })}
        onCancel={() => { setCreating(null); setEditing(null); }}
      />

      <OficiosBlock
        zipButton={<ZipButton count={attachmentsOf(["oficios"]).length} busy={zipping !== null} onClick={() => handleDownloadZip(["oficios"], "oficios")} />}
        oficios={oficios}
        invoices={invoices}
        canWrite={canDecide}
        onCorrect={(id) => setCorrecting({ kind: "oficio", id, note: "" })}
        creating={creating}
        editing={editing}
        setEditing={setEditing}
        saving={saving}
        onStartCreate={() => { setCreating("oficio"); setEditing(null); }}
        onStartEdit={(o) => { setEditing({ kind: "oficio", id: o.id, draft: { folio: o.folio ?? "", recipient: o.recipient ?? "", amount: o.amount, note: o.note ?? "" } }); setCreating(null); }}
        onCreate={handleCreateOficio}
        onUpdate={handleUpdateOficio}
        onDelete={(id) => setConfirmDelete({ kind: "oficio", id })}
        onCancel={() => { setCreating(null); setEditing(null); }}
      />

      <PaymentsBlock
        zipButton={<ZipButton count={attachmentsOf(["payments"]).length} busy={zipping !== null} onClick={() => handleDownloadZip(["payments"], "pagos")} />}
        payments={payments}
        oficios={oficios}
        invoices={invoices}
        providers={providers}
        canWrite={canDecide}
        onCorrect={(id) => setCorrecting({ kind: "payment", id, note: "" })}
        creating={creating}
        editing={editing}
        setEditing={setEditing}
        saving={saving}
        onStartCreate={() => { setCreating("payment"); setEditing(null); }}
        onStartEdit={(p) => { setEditing({ kind: "payment", id: p.id, draft: { amount: p.amount, paidOn: p.paidOn ?? "", trackingFolio: p.trackingFolio ?? "", note: p.note ?? "" } }); setCreating(null); }}
        onCreate={handleCreatePayment}
        onUpdate={handleUpdatePayment}
        onDelete={(id) => setConfirmDelete({ kind: "payment", id })}
        onCancel={() => { setCreating(null); setEditing(null); }}
      />

      <ReceiptsBlock
        zipButton={<ZipButton count={attachmentsOf(["receipts"]).length} busy={zipping !== null} onClick={() => handleDownloadZip(["receipts"], "recibos")} />}
        receipts={receipts}
        quotes={quotes}
        canWrite={canDecide}
        canCorrect={canDecide}
        onCorrect={(id) => setCorrecting({ kind: "receipt", id, note: "" })}
        creating={creating}
        editing={editing}
        setEditing={setEditing}
        saving={saving}
        onStartCreate={() => { setCreating("receipt"); setEditing(null); }}
        onStartEdit={(r) => { setEditing({ kind: "receipt", id: r.id, draft: { requester: r.requester ?? "", amount: r.amount, reference: r.reference ?? "", concept: r.concept ?? "" } }); setCreating(null); }}
        onCreate={handleCreateReceipt}
        onUpdate={handleUpdateReceipt}
        onDelete={(id) => setConfirmDelete({ kind: "receipt", id })}
        onCancel={() => { setCreating(null); setEditing(null); }}
      />
    </section>
  );
}

function QuotesBlock({ zipButton, quotes, providers, canWrite, canCorrect, onCorrect, creating, editing, setEditing, saving, onStartCreate, onStartEdit, onCreate, onUpdate, onDelete, onCancel }) {
  const [draft, setDraft] = useState({ providerId: "", entity: "", amount: "", description: "", _file: null });

  function resetDraft() {
    setDraft({ providerId: "", entity: "", amount: "", description: "", _file: null });
  }

  return (
    <div className="project-billing-block">
      <h4>
        <MdOutlineDescription /> Cotizaciones
        {zipButton}
        {canWrite ? (
          <button type="button" className="project-billing-add-btn" onClick={() => { resetDraft(); onStartCreate(); }}>
            <MdAdd /> Agregar
          </button>
        ) : null}
      </h4>
      <table className="project-billing-table">
        <thead>
          <tr>
            <th>Proveedor / Entidad</th>
            <th>Monto</th>
            <th>Fecha</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {creating === "quote" ? (
            <InlineForm colSpan={4} saving={saving} onSave={() => onCreate(draft)} onCancel={onCancel}>
              <label className="project-billing-field">
                <span>Proveedor</span>
                <select value={draft.providerId} onChange={(e) => setDraft({ ...draft, providerId: e.target.value })}>
                  <option value="">Opcional</option>
                  {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <label className="project-billing-field">
                <span>Entidad</span>
                <input value={draft.entity} onChange={(e) => setDraft({ ...draft, entity: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Monto *</span>
                <input type="number" required value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Descripción</span>
                <input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Archivo</span>
                <input type="file" onChange={(e) => setDraft({ ...draft, _file: e.target.files[0] ?? null })} />
              </label>
            </InlineForm>
          ) : null}
          {quotes.map((q) => {
            if (editing?.kind === "quote" && editing.id === q.id) {
              const ed = editing.draft;
              return (
                <InlineForm key={q.id} colSpan={4} saving={saving} onSave={() => onUpdate(q.id, ed)} onCancel={onCancel}>
                  <label className="project-billing-field">
                    <span>Proveedor</span>
                    <select value={ed.providerId} onChange={(e) => setEditing({ ...editing, draft: { ...ed, providerId: e.target.value } })}>
                      <option value="">Opcional</option>
                      {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </label>
                  <label className="project-billing-field">
                    <span>Entidad</span>
                    <input value={ed.entity} onChange={(e) => setEditing({ ...editing, draft: { ...ed, entity: e.target.value } })} />
                  </label>
                  <label className="project-billing-field">
                    <span>Monto *</span>
                    <input type="number" value={ed.amount} onChange={(e) => setEditing({ ...editing, draft: { ...ed, amount: e.target.value } })} />
                  </label>
                  <label className="project-billing-field">
                    <span>Descripción</span>
                    <input value={ed.description} onChange={(e) => setEditing({ ...editing, draft: { ...ed, description: e.target.value } })} />
                  </label>
                </InlineForm>
              );
            }
            return (
              <tr key={q.id}>
                <td>{orDash(q.providerName ?? q.entity)} <CorrectionChip record={q} /></td>
                <td>{MXN.format(q.amount)}</td>
                <td>{fmtDate(q.createdAt) ?? "—"}</td>
                <td className="project-billing-actions">
                  <FileButton fileId={q.fileId} />
                  <CorrectionButton show={canCorrect} onClick={() => onCorrect(q.id)} />
                  {canWrite ? (
                    <>
                      <button type="button" className="project-billing-icon-btn" onClick={() => onStartEdit(q)} title="Editar"><MdEdit /></button>
                      <button type="button" className="project-billing-icon-btn danger" onClick={() => onDelete(q.id)} title="Eliminar"><MdDelete /></button>
                    </>
                  ) : null}
                </td>
              </tr>
            );
          })}
          {quotes.length === 0 && creating !== "quote" ? (
            <tr><td colSpan={4} className="project-billing-empty">Sin cotizaciones</td></tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

function InvoicesBlock({ zipButton, invoices, quotes, providers, canWrite, canCorrect, onCorrect, creating, editing, setEditing, saving, onStartCreate, onStartEdit, onCreate, onUpdate, onDelete, onCancel }) {
  const [draft, setDraft] = useState({ quoteId: "", providerId: "", amount: "", material: "", invoiceFolio: "", fiscalFolio: "", destination: "", _file: null });

  function resetDraft() {
    setDraft({ quoteId: "", providerId: "", amount: "", material: "", invoiceFolio: "", fiscalFolio: "", destination: "", _file: null });
  }

  return (
    <div className="project-billing-block">
      <h4>
        <MdReceiptLong /> Facturas
        {zipButton}
        {canWrite ? (
          <button type="button" className="project-billing-add-btn" onClick={() => { resetDraft(); onStartCreate(); }}>
            <MdAdd /> Agregar
          </button>
        ) : null}
      </h4>
      <table className="project-billing-table">
        <thead>
          <tr>
            <th>Folio</th>
            <th>Proveedor</th>
            <th>Monto</th>
            <th>Oficio</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {creating === "invoice" ? (
            <InlineForm colSpan={5} saving={saving} onSave={() => onCreate(draft)} onCancel={onCancel}>
              <label className="project-billing-field">
                <span>Cotización</span>
                <select value={draft.quoteId} onChange={(e) => setDraft({ ...draft, quoteId: e.target.value })}>
                  <option value="">Opcional</option>
                  {quotes.map((q) => <option key={q.id} value={q.id}>{orDash(q.providerName)} — {MXN.format(q.amount)}</option>)}
                </select>
              </label>
              <label className="project-billing-field">
                <span>Proveedor</span>
                <select value={draft.providerId} onChange={(e) => setDraft({ ...draft, providerId: e.target.value })}>
                  <option value="">Opcional</option>
                  {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <label className="project-billing-field">
                <span>Monto *</span>
                <input type="number" required value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Folio factura</span>
                <input value={draft.invoiceFolio} onChange={(e) => setDraft({ ...draft, invoiceFolio: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Folio fiscal (UUID)</span>
                <input placeholder="XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX" value={draft.fiscalFolio} onChange={(e) => setDraft({ ...draft, fiscalFolio: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Material</span>
                <input value={draft.material} onChange={(e) => setDraft({ ...draft, material: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Destino</span>
                <input value={draft.destination} onChange={(e) => setDraft({ ...draft, destination: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Archivo</span>
                <input type="file" onChange={(e) => setDraft({ ...draft, _file: e.target.files[0] ?? null })} />
              </label>
            </InlineForm>
          ) : null}
          {invoices.map((inv) => {
            if (editing?.kind === "invoice" && editing.id === inv.id) {
              const ed = editing.draft;
              return (
                <InlineForm key={inv.id} colSpan={5} saving={saving} onSave={() => onUpdate(inv.id, ed)} onCancel={onCancel}>
                  <label className="project-billing-field">
                    <span>Proveedor</span>
                    <select value={ed.providerId} onChange={(e) => setEditing({ ...editing, draft: { ...ed, providerId: e.target.value } })}>
                      <option value="">Opcional</option>
                      {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </label>
                  <label className="project-billing-field">
                    <span>Monto *</span>
                    <input type="number" value={ed.amount} onChange={(e) => setEditing({ ...editing, draft: { ...ed, amount: e.target.value } })} />
                  </label>
                  <label className="project-billing-field">
                    <span>Folio factura</span>
                    <input value={ed.invoiceFolio} onChange={(e) => setEditing({ ...editing, draft: { ...ed, invoiceFolio: e.target.value } })} />
                  </label>
                  <label className="project-billing-field">
                    <span>Folio fiscal (UUID)</span>
                    <input placeholder="XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX" value={ed.fiscalFolio} onChange={(e) => setEditing({ ...editing, draft: { ...ed, fiscalFolio: e.target.value } })} />
                  </label>
                  <label className="project-billing-field">
                    <span>Material</span>
                    <input value={ed.material} onChange={(e) => setEditing({ ...editing, draft: { ...ed, material: e.target.value } })} />
                  </label>
                  <label className="project-billing-field">
                    <span>Destino</span>
                    <input value={ed.destination} onChange={(e) => setEditing({ ...editing, draft: { ...ed, destination: e.target.value } })} />
                  </label>
                </InlineForm>
              );
            }

            return (
              <tr key={inv.id}>
                <td>{orDash(inv.invoiceFolio)} <CorrectionChip record={inv} /></td>
                <td>{orDash(inv.providerName)}</td>
                <td>{MXN.format(inv.amount)}</td>
                <td>{orDash(inv.oficioFolio)}</td>
                <td className="project-billing-actions">
                  <FileButton fileId={inv.fileId} />
                  <CorrectionButton show={canCorrect} onClick={() => onCorrect(inv.id)} />
                  {canWrite ? (
                    <>
                      <button type="button" className="project-billing-icon-btn" onClick={() => onStartEdit(inv)} title="Editar"><MdEdit /></button>
                      <button type="button" className="project-billing-icon-btn danger" onClick={() => onDelete(inv.id)} title="Eliminar"><MdDelete /></button>
                    </>
                  ) : null}
                </td>
              </tr>
            );
          })}
          {invoices.length === 0 && creating !== "invoice" ? (
            <tr><td colSpan={5} className="project-billing-empty">Sin facturas</td></tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

function OficiosBlock({ zipButton, oficios, invoices, canWrite, onCorrect, creating, editing, setEditing, saving, onStartCreate, onStartEdit, onCreate, onUpdate, onDelete, onCancel }) {
  const [draft, setDraft] = useState({ folio: "", recipient: "", amount: "", note: "", invoiceIds: [], _file: null });

  function resetDraft() {
    setDraft({ folio: "", recipient: "", amount: "", note: "", invoiceIds: [], _file: null });
  }

  return (
    <div className="project-billing-block">
      <h4>
        <MdOutlineDescription /> Oficios
        {zipButton}
        {canWrite ? (
          <button type="button" className="project-billing-add-btn" onClick={() => { resetDraft(); onStartCreate(); }}>
            <MdAdd /> Agregar
          </button>
        ) : null}
      </h4>
      <table className="project-billing-table">
        <thead>
          <tr>
            <th>Folio</th>
            <th>Destinatario</th>
            <th>Monto</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {creating === "oficio" ? (
            <InlineForm colSpan={4} saving={saving} onSave={() => onCreate(draft)} onCancel={onCancel}>
              <label className="project-billing-field">
                <span>Folio *</span>
                <input required value={draft.folio} onChange={(e) => setDraft({ ...draft, folio: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Destinatario</span>
                <input value={draft.recipient} onChange={(e) => setDraft({ ...draft, recipient: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Monto *</span>
                <input type="number" required value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Nota</span>
                <input value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
              </label>
              {invoices.length > 0 ? (
                <fieldset className="project-billing-fieldset">
                  <legend>Facturas</legend>
                  {invoices.map((inv) => (
                    <label key={inv.id} className="project-billing-checkbox">
                      <input
                        type="checkbox"
                        checked={draft.invoiceIds.includes(inv.id)}
                        onChange={(e) => {
                          const ids = e.target.checked
                            ? [...draft.invoiceIds, inv.id]
                            : draft.invoiceIds.filter((x) => x !== inv.id);
                          setDraft({ ...draft, invoiceIds: ids });
                        }}
                      />
                      {orDash(inv.invoiceFolio)} — {MXN.format(inv.amount)}
                    </label>
                  ))}
                </fieldset>
              ) : null}
              <label className="project-billing-field">
                <span>Archivo</span>
                <input type="file" onChange={(e) => setDraft({ ...draft, _file: e.target.files[0] ?? null })} />
              </label>
            </InlineForm>
          ) : null}
          {oficios.map((o) => {
            if (editing?.kind === "oficio" && editing.id === o.id) {
              const ed = editing.draft;
              return (
                <InlineForm key={o.id} colSpan={4} saving={saving} onSave={() => onUpdate(o.id, ed)} onCancel={onCancel}>
                  <label className="project-billing-field">
                    <span>Folio</span>
                    <input value={ed.folio} onChange={(e) => setEditing({ ...editing, draft: { ...ed, folio: e.target.value } })} />
                  </label>
                  <label className="project-billing-field">
                    <span>Destinatario</span>
                    <input value={ed.recipient} onChange={(e) => setEditing({ ...editing, draft: { ...ed, recipient: e.target.value } })} />
                  </label>
                  <label className="project-billing-field">
                    <span>Monto *</span>
                    <input type="number" value={ed.amount} onChange={(e) => setEditing({ ...editing, draft: { ...ed, amount: e.target.value } })} />
                  </label>
                  <label className="project-billing-field">
                    <span>Nota</span>
                    <input value={ed.note} onChange={(e) => setEditing({ ...editing, draft: { ...ed, note: e.target.value } })} />
                  </label>
                </InlineForm>
              );
            }
            return (
              <tr key={o.id}>
                <td>{orDash(o.folio)} <CorrectionChip record={o} /></td>
                <td>{orDash(o.recipient)}</td>
                <td>{MXN.format(o.amount)}</td>
                <td className="project-billing-actions">
                  <FileButton fileId={o.stampedFileId} />
                  <CorrectionButton show={canWrite} onClick={() => onCorrect(o.id)} />
                  {canWrite ? (
                    <>
                      <button type="button" className="project-billing-icon-btn" onClick={() => onStartEdit(o)} title="Editar"><MdEdit /></button>
                      <button type="button" className="project-billing-icon-btn danger" onClick={() => onDelete(o.id)} title="Eliminar"><MdDelete /></button>
                    </>
                  ) : null}
                </td>
              </tr>
            );
          })}
          {oficios.length === 0 && creating !== "oficio" ? (
            <tr><td colSpan={4} className="project-billing-empty">Sin oficios</td></tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

function PaymentsBlock({ zipButton, payments, oficios, invoices, providers, canWrite, onCorrect, creating, editing, setEditing, saving, onStartCreate, onStartEdit, onCreate, onUpdate, onDelete, onCancel }) {
  const [draft, setDraft] = useState({ direction: "incoming", amount: "", oficioId: "", invoiceId: "", providerId: "", paidOn: "", trackingFolio: "", note: "", _file: null });

  function resetDraft() {
    setDraft({ direction: "incoming", amount: "", oficioId: "", invoiceId: "", providerId: "", paidOn: "", trackingFolio: "", note: "", _file: null });
  }

  return (
    <div className="project-billing-block">
      <h4>
        <MdPayment /> Pagos
        {zipButton}
        {canWrite ? (
          <button type="button" className="project-billing-add-btn" onClick={() => { resetDraft(); onStartCreate(); }}>
            <MdAdd /> Agregar
          </button>
        ) : null}
      </h4>
      <table className="project-billing-table">
        <thead>
          <tr>
            <th>Dirección</th>
            <th>Monto</th>
            <th>Fecha de pago</th>
            <th>Folio</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {creating === "payment" ? (
            <InlineForm colSpan={5} saving={saving} onSave={() => onCreate(draft)} onCancel={onCancel}>
              <label className="project-billing-field">
                <span>Tipo de pago</span>
                <select value={draft.direction} onChange={(e) => setDraft({ ...draft, direction: e.target.value })}>
                  <option value="incoming">Ingreso (a un oficio)</option>
                  <option value="outgoing">Egreso (a una factura)</option>
                </select>
              </label>
              <label className="project-billing-field">
                <span>Monto *</span>
                <input type="number" required value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />
              </label>
              {draft.direction === "incoming" ? (
                <label className="project-billing-field">
                  <span>Oficio</span>
                  <select value={draft.oficioId} onChange={(e) => setDraft({ ...draft, oficioId: e.target.value })}>
                    <option value="">Opcional</option>
                    {oficios.map((o) => <option key={o.id} value={o.id}>{orDash(o.folio)} — {MXN.format(o.amount)}</option>)}
                  </select>
                </label>
              ) : (
                <>
                  <label className="project-billing-field">
                    <span>Factura</span>
                    <select value={draft.invoiceId} onChange={(e) => setDraft({ ...draft, invoiceId: e.target.value })}>
                      <option value="">Opcional</option>
                      {invoices.map((inv) => <option key={inv.id} value={inv.id}>{orDash(inv.invoiceFolio)} — {MXN.format(inv.amount)}</option>)}
                    </select>
                  </label>
                  <label className="project-billing-field">
                    <span>Proveedor</span>
                    <select value={draft.providerId} onChange={(e) => setDraft({ ...draft, providerId: e.target.value })}>
                      <option value="">Opcional</option>
                      {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </label>
                </>
              )}
              <label className="project-billing-field">
                <span>Fecha de pago</span>
                <input type="date" value={draft.paidOn} onChange={(e) => setDraft({ ...draft, paidOn: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Folio de seguimiento</span>
                <input value={draft.trackingFolio} onChange={(e) => setDraft({ ...draft, trackingFolio: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Nota</span>
                <input value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Archivo</span>
                <input type="file" onChange={(e) => setDraft({ ...draft, _file: e.target.files[0] ?? null })} />
              </label>
            </InlineForm>
          ) : null}
          {payments.map((pay) => {
            if (editing?.kind === "payment" && editing.id === pay.id) {
              const ed = editing.draft;
              return (
                <InlineForm key={pay.id} colSpan={5} saving={saving} onSave={() => onUpdate(pay.id, ed)} onCancel={onCancel}>
                  <label className="project-billing-field">
                    <span>Monto *</span>
                    <input type="number" value={ed.amount} onChange={(e) => setEditing({ ...editing, draft: { ...ed, amount: e.target.value } })} />
                  </label>
                  <label className="project-billing-field">
                    <span>Fecha de pago</span>
                    <input type="date" value={ed.paidOn} onChange={(e) => setEditing({ ...editing, draft: { ...ed, paidOn: e.target.value } })} />
                  </label>
                  <label className="project-billing-field">
                    <span>Folio de seguimiento</span>
                    <input value={ed.trackingFolio} onChange={(e) => setEditing({ ...editing, draft: { ...ed, trackingFolio: e.target.value } })} />
                  </label>
                  <label className="project-billing-field">
                    <span>Nota</span>
                    <input value={ed.note} onChange={(e) => setEditing({ ...editing, draft: { ...ed, note: e.target.value } })} />
                  </label>
                </InlineForm>
              );
            }
            return (
              <tr key={pay.id}>
                <td>{DIRECTION_LABELS[pay.direction] ?? pay.direction} <CorrectionChip record={pay} /></td>
                <td>{MXN.format(pay.amount)}</td>
                <td>{fmtDate(pay.paidOn) ?? "—"}</td>
                <td>{orDash(pay.trackingFolio)}</td>
                <td className="project-billing-actions">
                  <FileButton fileId={pay.proofFileId} />
                  <CorrectionButton show={canWrite} onClick={() => onCorrect(pay.id)} />
                  {canWrite ? (
                    <>
                      <button type="button" className="project-billing-icon-btn" onClick={() => onStartEdit(pay)} title="Editar"><MdEdit /></button>
                      <button type="button" className="project-billing-icon-btn danger" onClick={() => onDelete(pay.id)} title="Eliminar"><MdDelete /></button>
                    </>
                  ) : null}
                </td>
              </tr>
            );
          })}
          {payments.length === 0 && creating !== "payment" ? (
            <tr><td colSpan={5} className="project-billing-empty">Sin pagos</td></tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

function ReceiptsBlock({ zipButton, receipts, quotes, canWrite, canCorrect, onCorrect, creating, editing, setEditing, saving, onStartCreate, onStartEdit, onCreate, onUpdate, onDelete, onCancel }) {
  const [draft, setDraft] = useState({ quoteId: "", requester: "", amount: "", reference: "", concept: "", _file: null });

  function resetDraft() {
    setDraft({ quoteId: "", requester: "", amount: "", reference: "", concept: "", _file: null });
  }

  return (
    <div className="project-billing-block">
      <h4>
        <MdReceiptLong /> Recibos referenciados
        {zipButton}
        {canWrite ? (
          <button type="button" className="project-billing-add-btn" onClick={() => { resetDraft(); onStartCreate(); }}>
            <MdAdd /> Agregar
          </button>
        ) : null}
      </h4>
      <table className="project-billing-table">
        <thead>
          <tr>
            <th>Solicitante</th>
            <th>Monto</th>
            <th>Referencia</th>
            <th>Concepto</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {creating === "receipt" ? (
            <InlineForm colSpan={5} saving={saving} onSave={() => onCreate(draft)} onCancel={onCancel}>
              <label className="project-billing-field">
                <span>Cotización</span>
                <select value={draft.quoteId} onChange={(e) => setDraft({ ...draft, quoteId: e.target.value })}>
                  <option value="">Opcional</option>
                  {quotes.map((q) => <option key={q.id} value={q.id}>{orDash(q.providerName)} — {MXN.format(q.amount)}</option>)}
                </select>
              </label>
              <label className="project-billing-field">
                <span>Solicitante</span>
                <input value={draft.requester} onChange={(e) => setDraft({ ...draft, requester: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Monto *</span>
                <input type="number" required value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Referencia</span>
                <input value={draft.reference} onChange={(e) => setDraft({ ...draft, reference: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Concepto</span>
                <input value={draft.concept} onChange={(e) => setDraft({ ...draft, concept: e.target.value })} />
              </label>
              <label className="project-billing-field">
                <span>Archivo</span>
                <input type="file" onChange={(e) => setDraft({ ...draft, _file: e.target.files[0] ?? null })} />
              </label>
            </InlineForm>
          ) : null}
          {receipts.map((r) => {
            if (editing?.kind === "receipt" && editing.id === r.id) {
              const ed = editing.draft;
              return (
                <InlineForm key={r.id} colSpan={5} saving={saving} onSave={() => onUpdate(r.id, ed)} onCancel={onCancel}>
                  <label className="project-billing-field">
                    <span>Solicitante</span>
                    <input value={ed.requester} onChange={(e) => setEditing({ ...editing, draft: { ...ed, requester: e.target.value } })} />
                  </label>
                  <label className="project-billing-field">
                    <span>Monto *</span>
                    <input type="number" value={ed.amount} onChange={(e) => setEditing({ ...editing, draft: { ...ed, amount: e.target.value } })} />
                  </label>
                  <label className="project-billing-field">
                    <span>Referencia</span>
                    <input value={ed.reference} onChange={(e) => setEditing({ ...editing, draft: { ...ed, reference: e.target.value } })} />
                  </label>
                  <label className="project-billing-field">
                    <span>Concepto</span>
                    <input value={ed.concept} onChange={(e) => setEditing({ ...editing, draft: { ...ed, concept: e.target.value } })} />
                  </label>
                </InlineForm>
              );
            }
            return (
              <tr key={r.id}>
                <td>{orDash(r.requester)} <CorrectionChip record={r} /></td>
                <td>{MXN.format(r.amount)}</td>
                <td>{orDash(r.reference)}</td>
                <td>{orDash(r.concept)}</td>
                <td className="project-billing-actions">
                  <FileButton fileId={r.fileId} />
                  <CorrectionButton show={canCorrect} onClick={() => onCorrect(r.id)} />
                  {canWrite ? (
                    <>
                      <button type="button" className="project-billing-icon-btn" onClick={() => onStartEdit(r)} title="Editar"><MdEdit /></button>
                      <button type="button" className="project-billing-icon-btn danger" onClick={() => onDelete(r.id)} title="Eliminar"><MdDelete /></button>
                    </>
                  ) : null}
                </td>
              </tr>
            );
          })}
          {receipts.length === 0 && creating !== "receipt" ? (
            <tr><td colSpan={5} className="project-billing-empty">Sin recibos</td></tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

export default ProjectBilling;
