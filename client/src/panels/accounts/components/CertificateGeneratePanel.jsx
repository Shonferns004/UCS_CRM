import { useEffect, useState } from 'react'
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, ChevronDown, GripVertical,
  Italic, Loader2, RotateCcw, Save, X,
} from 'lucide-react'
import { CertFontOptions } from './certificateFonts'

const TYPE_LABEL = {
  text: 'Text Field', longtext: 'Multi-line Text', number: 'Number', date: 'Date',
  time: 'Time', datetime: 'Date & Time', select: 'Select',
}

const DATE_FORMATS = [
  ['', 'As typed (YYYY-MM-DD)'],
  ['DD - Mon - YYYY', 'DD - Mon - YYYY'],
  ['DD MMM YYYY', 'DD MMM YYYY'],
  ['MMMM D, YYYY', 'MMMM D, YYYY'],
]

const clamp = (v, min, max) => Math.max(min, Math.min(max, v))

function NumInput({ id, value, min = 0, max = Infinity, fallback = 0, step, className, placeholder, ariaInvalid, onCommit }) {
  const [focus, setFocus] = useState(false)
  const [text, setText] = useState((value ?? fallback).toString())
  useEffect(() => {
    if (!focus) setText((value ?? fallback).toString())
  }, [value, focus])
  const display = value ?? fallback
  return (
    <input
      id={id}
      type="number"
      step={step}
      min={Number.isFinite(min) ? min : undefined}
      max={Number.isFinite(max) ? max : undefined}
      className={className}
      placeholder={placeholder}
      aria-invalid={ariaInvalid}
      value={focus ? text : display.toString()}
      onChange={(e) => setText(e.target.value)}
      onFocus={() => { setFocus(true); setText(display.toString()) }}
      onBlur={() => {
        setFocus(false)
        const n = Number(text)
        const next = Number.isFinite(n) ? clamp(n, min, max) : fallback
        setText(next.toString())
        if (next !== value) onCommit(next)
      }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
    />
  )
}

export default function CertificateGeneratePanel({
  fields, selectedKey, onSelect, onPatchField, onPatchStyle,
  canvasW, canvasH, backgroundSrc,
  tab, setTab, showGrid, setShowGrid, showBorders, setShowBorders,
  open, onClose, canManage, dirty, saving, onSave, onReset,
}) {
  const [advOpen, setAdvOpen] = useState(false)
  const [dateFmt, setDateFmt] = useState('')
  const sel = fields.find((f) => f.field_key === selectedKey) || null
  const selType = sel ? (sel.field_key === 'purpose' ? 'text' : (sel.field_type || 'text')) : ''
  const s = sel?.style || {}

  useEffect(() => {
    if (!sel) return
    const d = sel.style?.dateFormat || ''
    setDateFmt(['DD - Month - YYYY', 'DD - MM - YYYY', 'DD-MM-YYYY', 'DD/MM/YYYY'].includes(d) ? 'DD - Mon - YYYY' : d)
  }, [selectedKey, sel?.field_type, sel?.style?.dateFormat]) // eslint-disable-line react-hooks/exhaustive-deps

  const alignTo = (how) => {
    if (!sel) return
    const w = s.width || 100
    const h = s.height || 40
    const pos = {
      left: { x: 0 }, center: { x: Math.round((canvasW - w) / 2) }, right: { x: canvasW - w },
      top: { y: 0 }, middle: { y: Math.round((canvasH - h) / 2) }, bottom: { y: canvasH - h },
    }[how]
    if (pos) onPatchStyle(sel.field_key, pos)
  }

  return (
    <aside className={`gen-editor ${open ? 'open' : ''}`} aria-label="Certificate design properties">
      <style>{`
        .gen-editor { background:#fff; border:1px solid #E5E7EB; border-radius:14px; display:flex; flex-direction:column; min-width:0; overflow:hidden; box-shadow:0 1px 3px rgba(15,23,42,.05); max-height:calc(100vh - 150px); position:sticky; top:12px; font-family:inherit; color:#0F172A; box-sizing:border-box; }
        .gen-editor *, .gen-editor *::before, .gen-editor *::after { box-sizing:border-box; }
        .ge-head { display:flex; align-items:center; gap:8px; padding:11px 12px 9px; border-bottom:1px solid #E5E7EB; }
        .ge-head-t { min-width:0; flex:1; }
        .ge-title { font-size:14px; font-weight:700; line-height:1.25; }
        .ge-sub { font-size:11.5px; color:#64748B; margin-top:2px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .ge-dirty { font-size:10.5px; font-weight:700; color:#B45309; background:#FFFBEB; border:1px solid #FDE68A; border-radius:999px; padding:2px 7px; white-space:nowrap; }
        .ge-close { display:none; align-items:center; justify-content:center; width:30px; height:30px; border:1px solid #E5E7EB; border-radius:8px; background:#fff; color:#334155; cursor:pointer; flex-shrink:0; }
        .ge-close:hover { background:#EFF6FF; border-color:#BFDBFE; color:#2563EB; }
        .ge-tabs { display:flex; border-bottom:1px solid #E5E7EB; background:#F8FAFC; flex-shrink:0; }
        .ge-tab { flex:1; padding:9px 6px; border:none; background:transparent; font-size:12px; font-weight:600; color:#64748B; font-family:inherit; cursor:pointer; border-bottom:2px solid transparent; transition:color .15s, border-color .15s, background .15s; }
        .ge-tab:hover { color:#0F172A; background:#fff; }
        .ge-tab.active { color:#2563EB; border-bottom-color:#2563EB; background:#fff; }
        .ge-body { flex:1; min-height:0; overflow-y:auto; padding:11px 12px 14px; }
        .ge-sec-title { font-size:10.5px; font-weight:700; letter-spacing:.06em; text-transform:uppercase; color:#94A3B8; margin:14px 0 7px; }
        .ge-sec-title:first-child { margin-top:0; }
        .ge-field-list { display:grid; grid-template-columns:1fr 1fr; gap:5px; margin-bottom:10px; }
        .ge-field-chip { display:flex; align-items:center; gap:5px; padding:6px 8px; border:1px solid #E5E7EB; border-radius:8px; background:#fff; color:#334155; font-size:11.5px; font-weight:600; font-family:inherit; cursor:pointer; text-align:left; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .ge-field-chip:hover { border-color:#BFDBFE; background:#EFF6FF; color:#2563EB; }
        .ge-field-chip.sel { border-color:#2563EB; background:#EFF6FF; color:#2563EB; }
        .ge-empty { font-size:12px; color:#94A3B8; text-align:center; padding:18px 8px; border:1px dashed #E5E7EB; border-radius:10px; line-height:1.5; }
        .ge-lbl { font-size:11.5px; font-weight:600; color:#64748B; display:block; margin-bottom:4px; }
        .ge-inp { width:100%; padding:7px 9px; border:1px solid #E5E7EB; border-radius:8px; font-size:12.5px; font-family:inherit; color:#0F172A; background:#fff; outline:none; transition:border-color .15s, box-shadow .15s; }
        .ge-inp:focus { border-color:#2563EB; box-shadow:0 0 0 3px rgba(37,99,235,.12); }
        .ge-row { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
        .ge-field { margin-bottom:9px; min-width:0; }
        .ge-btnrow { display:flex; gap:5px; flex-wrap:wrap; align-items:center; }
        .ge-ibtn { display:inline-flex; align-items:center; justify-content:center; gap:5px; min-width:30px; height:30px; padding:0 8px; border:1px solid #E5E7EB; border-radius:8px; background:#fff; color:#334155; font-size:12px; font-family:inherit; cursor:pointer; transition:background .15s, border-color .15s, color .15s; }
        .ge-ibtn:hover { background:#EFF6FF; border-color:#BFDBFE; color:#2563EB; }
        .ge-ibtn.on { background:#EFF6FF; border-color:#BFDBFE; color:#2563EB; }
        .ge-ibtn.danger { color:#EF4444; }
        .ge-ibtn.danger:hover { background:#FEF2F2; border-color:#FECACA; color:#EF4444; }
        .ge-prop-head { display:flex; align-items:center; gap:9px; padding-bottom:9px; border-bottom:1px solid #E5E7EB; margin-bottom:10px; }
        .ge-prop-head .pico { width:32px; height:32px; border-radius:8px; background:#EFF6FF; color:#2563EB; display:flex; align-items:center; justify-content:center; flex-shrink:0; }
        .ge-prop-head .pname { display:block; font-size:13px; font-weight:700; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .ge-prop-head .ptype { display:block; font-size:11px; color:#94A3B8; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .ge-adv { border-top:1px solid #E5E7EB; margin-top:10px; padding-top:9px; }
        .ge-adv-btn { display:flex; align-items:center; justify-content:space-between; width:100%; padding:7px 9px; border:1px solid #E5E7EB; border-radius:8px; background:#F8FAFC; font-size:12px; font-weight:600; color:#0F172A; font-family:inherit; cursor:pointer; }
        .ge-adv-btn:hover { background:#EFF6FF; border-color:#BFDBFE; }
        .ge-check { display:flex; align-items:flex-start; gap:8px; font-size:12px; color:#334155; padding:6px 0; cursor:pointer; line-height:1.4; }
        .ge-check input { margin-top:2px; accent-color:#2563EB; width:14px; height:14px; flex-shrink:0; }
        .ge-toggle { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:8px 0; border-bottom:1px solid #F1F5F9; font-size:12px; color:#334155; }
        .ge-switch { position:relative; width:34px; height:19px; flex-shrink:0; }
        .ge-switch input { position:absolute; opacity:0; width:100%; height:100%; margin:0; cursor:pointer; }
        .ge-switch i { position:absolute; inset:0; background:#CBD5E1; border-radius:999px; transition:background .15s; pointer-events:none; }
        .ge-switch i::after { content:""; position:absolute; top:2px; left:2px; width:15px; height:15px; background:#fff; border-radius:50%; transition:transform .15s; box-shadow:0 1px 2px rgba(0,0,0,.2); }
        .ge-switch input:checked + i { background:#2563EB; }
        .ge-switch input:checked + i::after { transform:translateX(15px); }
        .ge-note { font-size:11px; color:#94A3B8; margin-top:8px; line-height:1.5; }
        .ge-bg { border:1px solid #E5E7EB; border-radius:10px; overflow:hidden; background:#F1F5F9; display:flex; align-items:center; justify-content:center; height:118px; margin-bottom:8px; }
        .ge-bg img { max-width:100%; max-height:100%; object-fit:contain; }
        .ge-foot { display:flex; gap:7px; align-items:center; padding:9px 12px; border-top:1px solid #E5E7EB; background:#F8FAFC; flex-shrink:0; }
        .ge-btn { display:inline-flex; align-items:center; justify-content:center; gap:6px; height:34px; padding:0 12px; border-radius:9px; border:1px solid #E5E7EB; background:#fff; color:#334155; font-size:12px; font-weight:600; font-family:inherit; cursor:pointer; white-space:nowrap; }
        .ge-btn:hover:not(:disabled) { background:#F1F5F9; }
        .ge-btn:disabled { opacity:.55; cursor:not-allowed; }
        .ge-btn.primary { background:#2563EB; border-color:#2563EB; color:#fff; flex:1; }
        .ge-btn.primary:hover:not(:disabled) { background:#1D4ED8; border-color:#1D4ED8; }
        .ge-foot .ge-btn:not(.primary) { padding:0 9px; }
        @media (max-width: 1150px) {
          .gen-editor { position:fixed; top:0; right:0; bottom:0; width:min(340px, 90vw); max-height:none; border-radius:0; z-index:2200; transform:translateX(103%); transition:transform .2s ease; }
          .gen-editor.open { transform:none; box-shadow:-12px 0 44px rgba(15,23,42,.25); }
          .ge-close { display:inline-flex; }
        }
      `}</style>

      <div className="ge-head">
        <div className="ge-head-t">
          <div className="ge-title">Design Properties</div>
          <div className="ge-sub">{sel ? `${sel.display_name || sel.field_key} selected` : 'Select a field to edit its design'}</div>
        </div>
        {dirty && <span className="ge-dirty">Unsaved</span>}
        <button type="button" className="ge-close" onClick={onClose} aria-label="Close design properties"><X size={15} /></button>
      </div>

      <div className="ge-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'field'} className={`ge-tab ${tab === 'field' ? 'active' : ''}`} onClick={() => setTab('field')}>Field Properties</button>
        <button type="button" role="tab" aria-selected={tab === 'canvas'} className={`ge-tab ${tab === 'canvas' ? 'active' : ''}`} onClick={() => setTab('canvas')}>Canvas Settings</button>
      </div>

      {tab === 'field' ? (
        <div className="ge-body">
          <div className="ge-sec-title">Fields on this certificate</div>
          <div className="ge-field-list">
            {fields.map((f) => (
              <button
                key={f.field_key}
                type="button"
                className={`ge-field-chip ${selectedKey === f.field_key ? 'sel' : ''}`}
                onClick={() => onSelect(f.field_key)}
                title={f.display_name || f.field_key}
              >
                {f.display_name || f.field_key}
              </button>
            ))}
          </div>

          {!sel ? (
            <div className="ge-empty">Select a field above or click it on the preview to edit its font, size, colour, alignment and position.</div>
          ) : (
            <>
              <div className="ge-prop-head">
                <span className="pico"><GripVertical size={15} /></span>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span className="pname">{sel.display_name || sel.field_key}</span>
                  <span className="ptype">{TYPE_LABEL[selType] || selType || 'Text'} · {sel.field_key}</span>
                </span>
              </div>

              <div className="ge-field">
                <label className="ge-lbl" htmlFor="ge-fname">Display Name</label>
                <input
                  id="ge-fname"
                  className="ge-inp"
                  value={sel.display_name || ''}
                  onChange={(e) => onPatchField(sel.field_key, { display_name: e.target.value })}
                  placeholder="Field label"
                />
              </div>

              <div className="ge-field">
                <label className="ge-lbl" htmlFor="ge-fdef">Default Value</label>
                <input
                  id="ge-fdef"
                  className="ge-inp"
                  value={sel.default_value || ''}
                  onChange={(e) => onPatchField(sel.field_key, { default_value: e.target.value })}
                  placeholder="Pre-filled value for this field"
                />
              </div>

              <div className="ge-field">
                <label className="ge-lbl" htmlFor="ge-fph">Placeholder</label>
                <input
                  id="ge-fph"
                  className="ge-inp"
                  value={s.placeholder || ''}
                  onChange={(e) => onPatchStyle(sel.field_key, { placeholder: e.target.value })}
                  placeholder="Shown when no value is available"
                />
              </div>

              {selType === 'select' && (
                <div className="ge-field">
                  <label className="ge-lbl" htmlFor="ge-fopts">Options (one per line)</label>
                  <textarea
                    id="ge-fopts"
                    className="ge-inp"
                    rows={4}
                    style={{ resize: 'vertical', fontFamily: 'inherit' }}
                    value={sel.options || ''}
                    onChange={(e) => onPatchField(sel.field_key, { options: e.target.value })}
                    placeholder={'CERTIFICATE OF APPRECIATION\nCERTIFICATE OF ACHIEVEMENT'}
                  />
                </div>
              )}

              {(selType === 'date' || selType === 'datetime') && (
                <div className="ge-field">
                  <label className="ge-lbl" htmlFor="ge-fdate">Date Format</label>
                  <select
                    id="ge-fdate"
                    className="ge-inp"
                    value={dateFmt}
                    onChange={(e) => { setDateFmt(e.target.value); onPatchStyle(sel.field_key, { dateFormat: e.target.value }) }}
                  >
                    {DATE_FORMATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
              )}

              <div className="ge-sec-title">Typography</div>
              <div className="ge-field">
                <label className="ge-lbl" htmlFor="ge-ffont">Font</label>
                <select id="ge-ffont" className="ge-inp" value={s.fontFamily || 'Arial'} onChange={(e) => onPatchStyle(sel.field_key, { fontFamily: e.target.value })}>
                  <CertFontOptions />
                </select>
              </div>
              <div className="ge-row">
                <div className="ge-field">
                  <label className="ge-lbl" htmlFor="ge-fsize">Size</label>
                  <NumInput id="ge-fsize" min={6} max={600} fallback={6} className="ge-inp" value={s.fontSize || 24} onCommit={(v) => onPatchStyle(sel.field_key, { fontSize: v })} />
                </div>
                <div className="ge-field">
                  <label className="ge-lbl" htmlFor="ge-fweight">Weight</label>
                  <select id="ge-fweight" className="ge-inp" value={String(s.fontWeight || 600)} onChange={(e) => onPatchStyle(sel.field_key, { fontWeight: Number(e.target.value) })}>
                    <option value="400">Normal (400)</option>
                    <option value="500">Medium (500)</option>
                    <option value="600">Semi-bold (600)</option>
                    <option value="700">Bold (700)</option>
                  </select>
                </div>
              </div>
              <div className="ge-field">
                <span className="ge-lbl">Style</span>
                <div className="ge-btnrow">
                  <button type="button" className={`ge-ibtn ${Number(s.fontWeight) >= 700 ? 'on' : ''}`} onClick={() => onPatchStyle(sel.field_key, { fontWeight: Number(s.fontWeight) >= 700 ? 400 : 700 })} aria-label="Bold" title="Bold"><Bold size={14} /></button>
                  <button type="button" className={`ge-ibtn ${s.fontStyle === 'italic' ? 'on' : ''}`} onClick={() => onPatchStyle(sel.field_key, { fontStyle: s.fontStyle === 'italic' ? 'normal' : 'italic' })} aria-label="Italic" title="Italic"><Italic size={14} /></button>
                  <span style={{ width: 4 }} />
                  <label className="ge-lbl" htmlFor="ge-fcolor" style={{ margin: 0, alignSelf: 'center' }}>Color</label>
                  <input id="ge-fcolor" type="color" value={s.color || '#111111'} onChange={(e) => onPatchStyle(sel.field_key, { color: e.target.value })} style={{ width: 34, height: 30, padding: 0, border: '1px solid #E5E7EB', borderRadius: 8, background: '#fff', cursor: 'pointer' }} aria-label="Text color" />
                </div>
              </div>
              <div className="ge-field">
                <span className="ge-lbl">Alignment</span>
                <div className="ge-btnrow">
                  {[['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight], ['justify', AlignJustify]].map(([v, Ico]) => (
                    <button key={v} type="button" className={`ge-ibtn ${s.textAlign === v ? 'on' : ''}`} onClick={() => onPatchStyle(sel.field_key, { textAlign: v })} aria-label={`Align ${v}`} title={`Align ${v}`}>
                      <Ico size={14} />
                    </button>
                  ))}
                </div>
              </div>
              <div className="ge-row">
                <div className="ge-field">
                  <label className="ge-lbl" htmlFor="ge-flh">Line Height</label>
                  <NumInput id="ge-flh" step="0.1" min={0.8} max={3} fallback={1.2} className="ge-inp" value={s.lineHeight ?? 1.2} onCommit={(v) => onPatchStyle(sel.field_key, { lineHeight: v })} />
                </div>
                <div className="ge-field">
                  <label className="ge-lbl" htmlFor="ge-fls">Letter Spacing</label>
                  <NumInput id="ge-fls" step="0.5" min={-500} max={500} fallback={0} className="ge-inp" value={s.letterSpacing ?? 0} onCommit={(v) => onPatchStyle(sel.field_key, { letterSpacing: v })} />
                </div>
              </div>
              <div className="ge-field">
                <label className="ge-lbl" htmlFor="ge-fvalign">Vertical</label>
                <select id="ge-fvalign" className="ge-inp" value={s.verticalAlign || 'middle'} onChange={(e) => onPatchStyle(sel.field_key, { verticalAlign: e.target.value })}>
                  <option value="top">Top</option>
                  <option value="middle">Middle</option>
                  <option value="bottom">Bottom</option>
                </select>
              </div>

              <div className="ge-sec-title">Position &amp; Size</div>
              <div className="ge-row">
                <div className="ge-field">
                  <label className="ge-lbl" htmlFor="ge-fx">X</label>
                  <NumInput id="ge-fx" min={0} max={canvasW} fallback={0} className="ge-inp" value={Math.round(s.x || 0)} onCommit={(v) => onPatchStyle(sel.field_key, { x: v })} />
                </div>
                <div className="ge-field">
                  <label className="ge-lbl" htmlFor="ge-fy">Y</label>
                  <NumInput id="ge-fy" min={0} max={canvasH} fallback={0} className="ge-inp" value={Math.round(s.y || 0)} onCommit={(v) => onPatchStyle(sel.field_key, { y: v })} />
                </div>
              </div>
              <div className="ge-row">
                <div className="ge-field">
                  <label className="ge-lbl" htmlFor="ge-fw">Width</label>
                  <NumInput id="ge-fw" min={40} max={canvasW} fallback={40} className="ge-inp" value={Math.round(s.width || 0)} onCommit={(v) => onPatchStyle(sel.field_key, { width: v })} />
                </div>
                <div className="ge-field">
                  <label className="ge-lbl" htmlFor="ge-fh">Height</label>
                  <NumInput id="ge-fh" min={16} max={canvasH} fallback={16} className="ge-inp" value={Math.round(s.height || 0)} onCommit={(v) => onPatchStyle(sel.field_key, { height: v })} />
                </div>
              </div>
              <div className="ge-field">
                <span className="ge-lbl">Align to canvas</span>
                <div className="ge-btnrow">
                  <button type="button" className="ge-ibtn" onClick={() => alignTo('left')} title="Align left" aria-label="Align left"><AlignLeft size={14} /></button>
                  <button type="button" className="ge-ibtn" onClick={() => alignTo('center')} title="Align center" aria-label="Align center"><AlignCenter size={14} /></button>
                  <button type="button" className="ge-ibtn" onClick={() => alignTo('right')} title="Align right" aria-label="Align right"><AlignRight size={14} /></button>
                  <span style={{ width: 3 }} />
                  <button type="button" className="ge-ibtn" onClick={() => alignTo('top')} title="Align top" aria-label="Align top" style={{ transform: 'rotate(90deg)' }}><AlignLeft size={14} /></button>
                  <button type="button" className="ge-ibtn" onClick={() => alignTo('middle')} title="Align middle" aria-label="Align middle" style={{ transform: 'rotate(90deg)' }}><AlignCenter size={14} /></button>
                  <button type="button" className="ge-ibtn" onClick={() => alignTo('bottom')} title="Align bottom" aria-label="Align bottom" style={{ transform: 'rotate(90deg)' }}><AlignRight size={14} /></button>
                </div>
              </div>

              <div className="ge-adv">
                <button type="button" className="ge-adv-btn" onClick={() => setAdvOpen((v) => !v)} aria-expanded={advOpen}>
                  Advanced Options
                  <ChevronDown size={14} style={{ transform: advOpen ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
                </button>
                {advOpen && (
                  <div style={{ paddingTop: 5 }}>
                    <label className="ge-check">
                      <input type="checkbox" checked={sel.required !== false} onChange={(e) => onPatchField(sel.field_key, { required: e.target.checked })} />
                      Required field
                    </label>
                    <label className="ge-check">
                      <input type="checkbox" checked={!s.hidden} onChange={(e) => onPatchStyle(sel.field_key, { hidden: !e.target.checked })} />
                      Show this field on the certificate
                    </label>
                    <label className="ge-check">
                      <input type="checkbox" checked={s.showBorder !== false} onChange={(e) => onPatchStyle(sel.field_key, { showBorder: e.target.checked })} />
                      Show field outline on the preview
                    </label>
                    <label className="ge-check">
                      <input type="checkbox" checked={s.autoFit !== false} onChange={(e) => onPatchStyle(sel.field_key, { autoFit: e.target.checked })} />
                      Auto-fit text to box
                    </label>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="ge-body">
          <div className="ge-sec-title">Background</div>
          <div className="ge-bg">
            {backgroundSrc ? <img src={backgroundSrc} alt="Certificate background" /> : <span style={{ fontSize: 12, color: '#94A3B8' }}>No background preview</span>}
          </div>
          <div style={{ fontSize: 11.5, color: '#64748B' }}>Canvas size: <b>{canvasW} × {canvasH} px</b></div>

          <div className="ge-sec-title">Preview Guides</div>
          <div className="ge-toggle">
            <span>Show grid</span>
            <span className="ge-switch"><input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} aria-label="Show grid" /><i /></span>
          </div>
          <div className="ge-toggle">
            <span>Show field outlines</span>
            <span className="ge-switch"><input type="checkbox" checked={showBorders} onChange={(e) => setShowBorders(e.target.checked)} aria-label="Show field outlines" /><i /></span>
          </div>
          <div className="ge-note">
            Grid and outlines are preview aids only — they never appear on the generated certificate. Drag a field on the preview to move it, or use X/Y under Field Properties.
          </div>
        </div>
      )}

      {canManage && (
        <div className="ge-foot">
          {dirty && (
            <button type="button" className="ge-btn" onClick={onReset} title="Discard design edits">
              <RotateCcw size={13} /> Reset
            </button>
          )}
          <button type="button" className="ge-btn primary" onClick={onSave} disabled={saving || !dirty} title="Save this design back to the template">
            {saving ? <Loader2 size={13} className="spin" /> : <Save size={13} />}
            {saving ? 'Saving…' : dirty ? 'Save to template' : 'Design saved'}
          </button>
        </div>
      )}
    </aside>
  )
}
