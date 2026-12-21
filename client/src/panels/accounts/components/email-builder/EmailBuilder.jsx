import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiDelete, apiGet, apiPost, apiPut } from '../../api/auth';
import {
  Columns2, Heading1, Image as ImageIcon, Minus, MousePointerClick,
  PanelBottom, ImagePlus, Paperclip, Text as TextIcon,
} from 'lucide-react';
import BuilderCanvas from './BuilderCanvas';
import BlockInspector from './BlockInspector';
import PreviewPane from './PreviewPane';
import { BLOCK_MENU, createBlock, createDefaultDesign, DEFAULT_SETTINGS } from './blocks';
import './emailBuilder.css';

const SAMPLE = { name: 'Sample Donor', email: 'donor@example.com' };
const BLOCK_ICONS = {
  header: ImageIcon,
  heading: Heading1,
  text: TextIcon,
  image: ImagePlus,
  imageText: Columns2,
  button: MousePointerClick,
  attachments: Paperclip,
  divider: Minus,
  footer: PanelBottom,
};

function designFromTemplate(template) {
  const design = createDefaultDesign();
  const body = String(template?.body || '').trim();
  design.blocks = [
    createBlock('logo'),
    { ...createBlock('heading'), text: template?.name || template?.subject || 'Email template' },
    { ...createBlock('text'), text: body || 'Write your message here.' },
    createBlock('button'),
    createBlock('footer'),
  ];
  return design;
}

export default function EmailBuilder({ templateId, onSaved, onCancel }) {
  const [editingId, setEditingId] = useState(null);
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [companies, setCompanies] = useState([]);
  const [ngos, setNgos] = useState([]);
  const [design, setDesign] = useState(() => createDefaultDesign());
  const [selectedId, setSelectedId] = useState(null);
  const [device, setDevice] = useState('desktop');
  const [sample, setSample] = useState(SAMPLE);
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewError, setPreviewError] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [loadingTemplate, setLoadingTemplate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(null);
  const pendingFilesRef = useRef(new Map());
  const removedAttachmentIdsRef = useRef(new Set());

  useEffect(() => {
    let cancelled = false;
    apiGet('/social-settings/companies')
      .then((data) => { if (!cancelled) setCompanies(Array.isArray(data?.companies) ? data.companies : []); })
      .catch(() => {});
    apiGet('/social-settings/ngos')
      .then((data) => { if (!cancelled) setNgos(Array.isArray(data?.ngos) ? data.ngos : []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!templateId) {
        pendingFilesRef.current = new Map();
        removedAttachmentIdsRef.current = new Set();
        const fresh = createDefaultDesign();
        setEditingId(null);
        setDesign(fresh);
        setSelectedId(fresh.blocks[0]?.id || null);
        setName('');
        setSubject('');
        setCompanyId('');
        return;
      }
      setLoadingTemplate(true);
      setError(null);
      try {
        const template = await apiGet(`/accounts/bulk-email/templates/${templateId}`);
        if (cancelled) return;
        pendingFilesRef.current = new Map();
        removedAttachmentIdsRef.current = new Set();
        let nextDesign = template?.design && Array.isArray(template.design.blocks)
          ? { ...createDefaultDesign(), ...template.design, settings: { ...DEFAULT_SETTINGS, ...(template.design.settings || {}) } }
          : designFromTemplate(template);
        // Load existing saved attachments into the Attachments block (create one
        // at the end if an older template has attachments but no block yet).
        if (template?.has_attachment || Number(template?.attachment_count) > 0) {
          try {
            const meta = await apiGet(`/accounts/bulk-email/templates/${template.id}/attachments`);
            if (cancelled) return;
            const files = (Array.isArray(meta?.attachments) ? meta.attachments : []).map((a) => ({
              id: String(a.id),
              name: a.filename || 'attachment',
              size: Number(a.size) || 0,
              type: a.contentType || 'application/octet-stream',
            }));
            if (files.length) {
              const existingIndex = nextDesign.blocks.findIndex((block) => block.type === 'attachments');
              if (existingIndex >= 0) {
                nextDesign = {
                  ...nextDesign,
                  blocks: nextDesign.blocks.map((block, index) => (index === existingIndex ? { ...block, files } : block)),
                };
              } else {
                const block = createBlock('attachments');
                block.files = files;
                nextDesign = { ...nextDesign, blocks: [...nextDesign.blocks, block] };
              }
            }
          } catch { /* keep design usable if attachment metadata fails */ }
        }
        setEditingId(String(template.id));
        setName(template.name || '');
        setSubject(template.subject || '');
        setCompanyId(template.company_id ? String(template.company_id) : '');
        setDesign(nextDesign);
        setSelectedId(nextDesign.blocks[0]?.id || null);
      } catch (err) {
        if (!cancelled) setError(err?.message || 'Could not load the template.');
      } finally {
        if (!cancelled) setLoadingTemplate(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [templateId]);

  useEffect(() => {
    const timer = setTimeout(async () => {
      setPreviewLoading(true);
      setPreviewError(null);
      try {
        const result = await apiPost('/accounts/bulk-email/templates/preview', {
          design,
          name: sample.name,
          email: sample.email,
        });
        setPreviewHtml(result?.html || '');
      } catch (err) {
        setPreviewError(err?.message || 'Could not render the preview.');
      } finally {
        setPreviewLoading(false);
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [design, sample.name, sample.email]);

  const selectedBlock = useMemo(
    () => design.blocks.find((block) => block.id === selectedId) || null,
    [design.blocks, selectedId],
  );

  const updateDesign = useCallback((updater) => {
    setDesign((current) => updater(current));
  }, []);

  const updateSettings = (patch) => {
    updateDesign((current) => ({ ...current, settings: { ...current.settings, ...patch } }));
  };

  const insertBlock = (type, index) => {
    if (type === 'attachments') {
      const existing = design.blocks.find((block) => block.type === 'attachments');
      if (existing) {
        setSelectedId(existing.id);
        return;
      }
    }
    const block = createBlock(type);
    setDesign((current) => {
      const blocks = [...current.blocks];
      const at = Math.max(0, Math.min(blocks.length, index ?? blocks.length));
      blocks.splice(at, 0, block);
      return { ...current, blocks };
    });
    setSelectedId(block.id);
  };

  const moveBlock = (id, finalIndex) => {
    setDesign((current) => {
      const from = current.blocks.findIndex((block) => block.id === id);
      if (from < 0) return current;
      const blocks = [...current.blocks];
      const [block] = blocks.splice(from, 1);
      const at = Math.max(0, Math.min(blocks.length, finalIndex));
      blocks.splice(at, 0, block);
      return { ...current, blocks };
    });
  };

  const duplicateBlock = (id) => {
    setDesign((current) => {
      const index = current.blocks.findIndex((block) => block.id === id);
      if (index < 0) return current;
      if (current.blocks[index].type === 'attachments') return current;
      const clone = { ...current.blocks[index], id: createBlock(current.blocks[index].type).id };
      if (Array.isArray(clone.images)) clone.images = clone.images.map((img) => ({ ...img }));
      if (Array.isArray(clone.items)) clone.items = clone.items.map((item) => ({ ...item }));
      if (Array.isArray(clone.files)) clone.files = clone.files.map((file) => ({ ...file }));
      const blocks = [...current.blocks];
      blocks.splice(index + 1, 0, clone);
      return { ...current, blocks };
    });
  };

  const deleteBlock = (id) => {
    const target = design.blocks.find((block) => block.id === id);
    if (target?.type === 'attachments') {
      for (const file of Array.isArray(target.files) ? target.files : []) {
        const key = String(file.id || '');
        if (key.startsWith('pending-')) pendingFilesRef.current.delete(key);
        else if (key) removedAttachmentIdsRef.current.add(key);
      }
    }
    setDesign((current) => ({ ...current, blocks: current.blocks.filter((block) => block.id !== id) }));
    if (selectedId === id) setSelectedId(null);
  };

  const attachFilesToBlock = (block, fileList) => {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    const existing = Array.isArray(block.files) ? block.files : [];
    const accepted = [];
    for (const file of incoming) {
      if (existing.length + accepted.length >= 10) {
        setError('You can attach up to 10 files per template.');
        break;
      }
      if (file.size > 20 * 1024 * 1024) {
        setError(`${file.name} is larger than 20 MB.`);
        continue;
      }
      const tempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      pendingFilesRef.current.set(tempId, file);
      accepted.push({
        id: tempId,
        name: file.name || 'attachment',
        size: Number(file.size) || 0,
        type: file.type || 'application/octet-stream',
        pending: true,
      });
    }
    if (!accepted.length) return;
    setDesign((current) => ({
      ...current,
      blocks: current.blocks.map((item) => (
        item.id === block.id ? { ...item, files: [...(Array.isArray(item.files) ? item.files : []), ...accepted] } : item
      )),
    }));
  };

  const removeAttachmentFromBlock = (block, file) => {
    const key = String(file.id || '');
    if (key.startsWith('pending-')) pendingFilesRef.current.delete(key);
    else if (key) removedAttachmentIdsRef.current.add(key);
    setDesign((current) => ({
      ...current,
      blocks: current.blocks.map((item) => (
        item.id === block.id
          ? { ...item, files: (Array.isArray(item.files) ? item.files : []).filter((entry) => String(entry.id) !== key) }
          : item
      )),
    }));
  };

  const uploadImage = async (file, apply) => {
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const result = await apiPost('/accounts/bulk-email/assets', form);
      if (!result?.url) throw new Error('Upload did not return an image URL');
      apply(result.url);
    } catch (err) {
      setError(err?.message || 'Could not upload the image.');
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    if (!name.trim()) { setError('Template name is required.'); return; }
    if (!subject.trim()) { setError('Template subject is required.'); return; }
    if (!design.blocks.length) { setError('Add at least one block to the email.'); return; }

    setSaving(true);
    setError(null);
    try {
      const basePayload = { name: name.trim(), subject: subject.trim(), design, company_id: companyId || null };
      const saved = editingId
        ? await apiPut(`/accounts/bulk-email/templates/${editingId}`, basePayload)
        : await apiPost('/accounts/bulk-email/templates', basePayload);
      const templateId = saved?.id || editingId;
      if (!templateId) throw new Error('Could not save the template.');
      if (saved?.id) setEditingId(String(saved.id));

      // Remove attachments the user deleted from the Attachments block.
      for (const attachmentId of removedAttachmentIdsRef.current) {
        await apiDelete(`/accounts/bulk-email/templates/${templateId}/attachments/${attachmentId}`);
      }
      removedAttachmentIdsRef.current = new Set();

      // Upload newly attached files and store their real attachment ids in the design.
      const pending = [];
      for (const block of design.blocks) {
        if (block.type !== 'attachments') continue;
        for (const file of Array.isArray(block.files) ? block.files : []) {
          const key = String(file.id || '');
          if (!file.pending && !key.startsWith('pending-')) continue;
          const localFile = pendingFilesRef.current.get(key);
          if (localFile) pending.push({ ...file, localFile });
        }
      }
      let finalDesign = design;
      if (pending.length) {
        const form = new FormData();
        pending.forEach((entry) => form.append('attachments', entry.localFile));
        const uploaded = await apiPost(`/accounts/bulk-email/templates/${templateId}/attachments`, form, 300000);
        const uploadList = Array.isArray(uploaded?.attachments) ? uploaded.attachments : [];
        const byName = new Map();
        for (const item of uploadList) {
          const key = String(item.filename || '');
          if (!byName.has(key)) byName.set(key, []);
          byName.get(key).push(item);
        }
        const replacements = new Map();
        for (const entry of pending) {
          const match = (byName.get(entry.name) || []).shift()
            || uploadList.find((item) => String(item.filename || '') === entry.name);
          if (match) {
            replacements.set(entry.id, {
              id: String(match.id),
              name: match.filename || entry.name,
              size: Number(match.size) || entry.size,
              type: match.contentType || entry.type,
              pending: false,
            });
          }
        }
        if (replacements.size) {
          finalDesign = {
            ...design,
            blocks: design.blocks.map((block) => {
              if (block.type !== 'attachments') return block;
              return {
                ...block,
                files: (Array.isArray(block.files) ? block.files : []).map((file) => replacements.get(file.id) || file),
              };
            }),
          };
          setDesign(finalDesign);
          await apiPut(`/accounts/bulk-email/templates/${templateId}`, {
            name: name.trim(), subject: subject.trim(), design: finalDesign, company_id: companyId || null,
          });
        }
      }
      pendingFilesRef.current = new Map();
      onSaved?.({ ...(saved || {}), id: templateId, design: finalDesign });
    } catch (err) {
      setError(err?.message || 'Could not save the template.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="eb-builder">
      <div className="eb-builder-toolbar">
        <label className="be-field eb-grow" style={{ marginBottom: 0 }}>
          <span>Template name</span>
          <input className="be-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Donor Newsletter" />
        </label>
        <label className="be-field eb-grow" style={{ marginBottom: 0 }}>
          <span>Subject</span>
          <input className="be-input" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Email subject line" />
        </label>
        <label className="be-field eb-company-field" style={{ marginBottom: 0 }}>
          <span>Company / NGO</span>
          <select className="be-select" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            <option value="">Which company&apos;s template?</option>
            {companies.length > 0 && (
              <optgroup label="Companies">
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </optgroup>
            )}
            {ngos.length > 0 && (
              <optgroup label="NGOs">
                {ngos.map((n) => <option key={n.id} value={n.id}>{n.name}{n.code ? ` (${n.code})` : ''}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        <div className="eb-actions">
          {onCancel ? <button type="button" className="be-link-btn" onClick={onCancel}>Cancel</button> : null}
          <button type="button" className="be-btn-small" onClick={save} disabled={saving || loadingTemplate}>
            {saving ? 'Saving...' : editingId ? 'Update template' : 'Save template'}
          </button>
        </div>
      </div>

      {error ? <div className="be-alert">{error}</div> : null}

      {loadingTemplate ? (
        <div className="eb-panel"><div className="eb-empty-note">Loading template...</div></div>
      ) : (
        <div className="eb-builder-grid">
          <div>
            <section className="eb-panel">
              <h3 className="eb-panel-title">Add blocks</h3>
              <div className="eb-palette">
                {BLOCK_MENU.map((item) => (
                  <button
                    key={item.type}
                    type="button"
                    className="eb-palette-btn"
                    draggable
                    onDragStart={(event) => {
                      const payload = JSON.stringify({ kind: 'palette', type: item.type });
                      event.dataTransfer.effectAllowed = 'copy';
                      event.dataTransfer.setData('application/x-email-block', payload);
                      event.dataTransfer.setData('text/plain', payload);
                    }}
                    onClick={() => insertBlock(item.type, design.blocks.length)}
                  >
                    {(() => {
                      const BlockIcon = BLOCK_ICONS[item.type] || TextIcon;
                      return (
                        <>
                          <span className="eb-palette-ico" aria-hidden="true"><BlockIcon size={15} /></span>
                          <span className="eb-palette-text">{item.label}</span>
                          <span className="eb-palette-plus" aria-hidden="true">+</span>
                        </>
                      );
                    })()}
                  </button>
                ))}
              </div>
            </section>
          </div>

          <BuilderCanvas
            blocks={design.blocks}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onInsert={insertBlock}
            onUpdate={(id, patch) => updateDesign((current) => ({
              ...current,
              blocks: current.blocks.map((block) => (block.id === id ? { ...block, ...patch } : block)),
            }))}
            onMove={moveBlock}
            onDuplicate={duplicateBlock}
            onDelete={deleteBlock}
            settingsPanel={selectedBlock ? (
              <section className="eb-panel eb-block-settings-panel">
                <BlockInspector
                  block={selectedBlock}
                  onChange={(next) => {
                    updateDesign((current) => ({
                      ...current,
                      blocks: current.blocks.map((block) => (block.id === next.id ? next : block)),
                    }));
                  }}
                  onUpload={uploadImage}
                  uploading={uploading}
                  onAttachFiles={attachFilesToBlock}
                  onRemoveAttachment={removeAttachmentFromBlock}
                />
              </section>
            ) : null}
          />

          {!loadingTemplate ? (
            <div className="eb-builder-preview">
              <PreviewPane
                html={previewHtml}
                loading={previewLoading}
                error={previewError}
                device={device}
                onDeviceChange={setDevice}
                sample={sample}
                onSampleChange={setSample}
              />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
