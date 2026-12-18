import { useState, useEffect, useCallback } from 'react';
import { apiGet, apiPut, apiPost } from '../api/auth';
import {
  Wallet, Calendar, Layers, CalendarDays, Trophy, Percent,
  RotateCcw, Save, Trash2, Pencil, Plus, Check, X,
} from 'lucide-react';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Sundays earn no AKI from 1 Oct 2026 (backend/src/utils/sundayRules.js), so the
// Sunday slab editor is hidden. The stored Sunday slabs are kept untouched —
// they still apply to every month before that date.
const EDITABLE_DAYS = DAY_NAMES.filter((d) => d !== 'Sunday');

const fmt = (n) => (n === Infinity ? '∞' : Number(n).toLocaleString('en-IN'));
const pad2 = (n) => String(n).padStart(2, '0');
const todayDateLabel = () => {
  const d = new Date();
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
};
const rangeLabel = (r) => `₹${fmt(r.min)}${r.max === Infinity ? '+' : `–${fmt(r.max)}`}`;

export default function IncentiveSetup() {
  const [slabs, setSlabs] = useState(null);
  const [rules, setRules] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [toast, setToast] = useState('');
  const [saving, setSaving] = useState(false);

  const [editing, setEditing] = useState(null); // { day, index }
  const [editVal, setEditVal] = useState({ min: '', max: '', incentive: '' });

  const [newVal, setNewVal] = useState({}); // day -> { min, max, incentive }

  const flash = (m) => { setToast(m); setTimeout(() => setToast(''), 2600); };

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const data = await apiGet('/incentive/aki-config');
      setSlabs(data?.slabs || {});
      setRules(data?.rules || {});
    } catch (e) {
      setErr(e.message || 'Failed to load incentive config');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const totalSlabs = useCallback(() => {
    if (!slabs) return 0;
    return EDITABLE_DAYS.reduce((sum, d) => sum + (slabs[d]?.length || 0), 0);
  }, [slabs]);

  const totalDays = useCallback(() => (slabs ? EDITABLE_DAYS.filter(d => (slabs[d] || []).length > 0).length : 0), [slabs]);

  const topIncentive = useCallback(() => {
    if (!slabs) return 0;
    let max = 0;
    for (const d of EDITABLE_DAYS) {
      for (const r of slabs[d] || []) max = Math.max(max, Number(r.incentive) || 0);
    }
    return max;
  }, [slabs]);

  const startEdit = (day, index, r) => {
    setEditing({ day, index });
    setEditVal({ min: r.min == null ? '' : String(r.min), max: r.max === Infinity || r.max == null ? '' : String(r.max), incentive: String(r.incentive) });
  };

  const saveEdit = () => {
    if (!editing) return;
    const { day, index } = editing;
    const list = [...(slabs[day] || [])];
    const min = editVal.min !== '' ? Number(editVal.min) : null;
    const max = editVal.max !== '' ? Number(editVal.max) : Infinity;
    const incentive = Number(editVal.incentive);
    if (min == null || Number.isNaN(incentive) || max != null && Number.isNaN(max)) { setErr('Enter a valid min, max and incentive.'); return; }
    setErr('');
    list[index] = { min, max, incentive };
    setSlabs(prev => ({ ...prev, [day]: list }));
    setEditing(null);
  };

  const removeSlab = (day, index) => {
    const list = (slabs[day] || []).filter((_, i) => i !== index);
    setSlabs(prev => ({ ...prev, [day]: list }));
    if (editing && editing.day === day && editing.index === index) setEditing(null);
  };

  const addSlab = (day) => {
    const v = newVal[day] || {};
    const min = v.min !== '' && v.min != null ? Number(v.min) : null;
    const max = v.max !== '' && v.max != null ? Number(v.max) : Infinity;
    const incentive = v.incentive != null && v.incentive !== '' ? Number(v.incentive) : null;
    if (min == null || incentive == null || Number.isNaN(min) || Number.isNaN(incentive)) { setErr(`Enter min, max and incentive for ${day}.`); return; }
    setErr('');
    const list = [...(slabs[day] || []), { min, max, incentive }].sort((a, b) => a.min - b.min);
    setSlabs(prev => ({ ...prev, [day]: list }));
    setNewVal(prev => ({ ...prev, [day]: { min: '', max: '', incentive: '' } }));
  };

  const setInput = (key, value) => setEditVal(prev => ({ ...prev, [key]: value }));

  const persistSlabs = async () => {
    await apiPut('/incentive/aki-slabs', { slabs });
  };

  const saveAll = async () => {
    setSaving(true);
    setErr('');
    try {
      await persistSlabs();
      flash('Incentive settings saved.');
    } catch (e) {
      setErr(e.message || 'Failed to save incentive settings');
    } finally {
      setSaving(false);
    }
  };

  const resetAll = async () => {
    if (!window.confirm('Reset all AKI slabs and incentive rules to system defaults?')) return;
    setSaving(true);
    setErr('');
    try {
      const data = await apiPost('/incentive/aki-config/reset', {});
      setSlabs(data?.slabs || {});
      setRules(data?.rules || {});
      flash('Reset to defaults.');
    } catch (e) {
      setErr(e.message || 'Failed to reset config');
    } finally {
      setSaving(false);
    }
  };

  const todayDay = DAY_NAMES[new Date().getDay()];
  const todaySlabs = (slabs && slabs[todayDay]) || [];
  const todayTop = todaySlabs.reduce((best, r) => (Number(r.incentive) || 0) > Number(best?.incentive || -1) ? r : best, null);
  const topShown = todayTop || (topIncentive() > 0 ? { incentive: topIncentive(), min: 0 } : null);
  const overage = rules?.monthlyIncentivePercent != null ? `${rules.monthlyIncentivePercent}%` : '—';
  const toneOf = (day) => (day === todayDay ? 'is-today' : (day === 'Tuesday' || day === 'Saturday') ? 'is-sky' : 'is-sage');

  return (
    <div className="aki-page">
      {toast && <div className="aki-toast">{toast}</div>}
      {err && <div className="aki-err">{err}</div>}

      {/* AKI Hero Card */}
      <section className="aki-hero">
        <div className="aki-hero-top">
          <div className="aki-hero-left">
            <span className="aki-hero-ico"><Wallet size={22} /></span>
            <div>
              <h2>Aaj Ka Incentive (AKI)</h2>
              <div className="aki-hero-date">
                <Calendar size={15} />
                <span>Date : {todayDateLabel()}</span>
              </div>
              <div className="aki-ngo-chips">
                {['BSCT', 'AFLF', 'MANN'].map((n) => <span key={n} className="aki-ngo-chip">{n}</span>)}
              </div>
            </div>
          </div>
          <div className="aki-hero-right">
            <div className="aki-hero-badges">
              <span className="aki-hero-badge is-primary">{todayDay} slabs</span>
              <span className="aki-hero-badge">{totalSlabs()} total slabs</span>
            </div>
            <span className="aki-hero-topnote">
              {topShown
                ? <>Top incentive ₹{fmt(topShown.incentive)} at ₹{fmt(topShown.min)}+</>
                : 'No incentive slabs configured yet'}
            </span>
          </div>
        </div>

        <div className="aki-ranges-grid">
          {['BSCT', 'AFLF', 'MANN'].map((ngo) => (
            <div key={ngo} className="aki-range-col">
              <div className="aki-range-col-title">{ngo} · {todayDay} Ranges</div>
              {todaySlabs.length === 0 ? (
                <div className="aki-range-empty">No slabs configured for {todayDay}.</div>
              ) : (
                <div className="aki-range-list">
                  {todaySlabs.map((r, i) => (
                    <div key={i} className="aki-range-row">
                      <span>{rangeLabel(r)}</span>
                      <span className="aki-range-amt">₹{fmt(r.incentive)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="aki-hero-quote">“Har roz jeeto, har roz badho — aaj ka collection aaj hi kamaao!”</div>
      </section>

      {/* KPI Strip */}
      <div className="aki-kpi-grid">
        <div className="aki-kpi">
          <span className="aki-kpi-ico is-variant"><Layers size={18} /></span>
          <div>
            <div className="aki-kpi-label">Total AKI Slabs</div>
            <div className="aki-kpi-value">{totalSlabs().toLocaleString('en-IN')}</div>
          </div>
        </div>
        <div className="aki-kpi">
          <span className="aki-kpi-ico is-variant"><CalendarDays size={18} /></span>
          <div>
            <div className="aki-kpi-label">Days Configured</div>
            <div className="aki-kpi-value is-primary">{totalDays()} / 7</div>
          </div>
        </div>
        <div className="aki-kpi">
          <span className="aki-kpi-ico is-amber"><Trophy size={18} /></span>
          <div>
            <div className="aki-kpi-label">Top Incentive</div>
            <div className="aki-kpi-value is-secondary">₹{topIncentive().toLocaleString('en-IN')}</div>
          </div>
        </div>
        <div className="aki-kpi">
          <span className="aki-kpi-ico is-sky"><Percent size={18} /></span>
          <div>
            <div className="aki-kpi-label">Monthly Overage %</div>
            <div className="aki-kpi-value is-tertiary">{overage}</div>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="aki-panel">
          <div className="aki-loading">
            {[0, 1, 2].map((i) => <div key={i} className="si-shimmer" style={{ height: 220, borderRadius: 12 }} />)}
          </div>
        </div>
      ) : (
        <>
          {/* Daily AKI Slabs */}
          <div className="aki-daily">
            <div className="aki-daily-head">
              <h3>Daily AKI Slabs</h3>
              <p>Set collection amount slabs → incentive per day · the last slab's max as ∞ is the top bracket</p>
            </div>

            <div className="aki-days-grid">
              {EDITABLE_DAYS.map((day) => {
                const list = (slabs && slabs[day]) || [];
                const nv = newVal[day] || { min: '', max: '', incentive: '' };
                const rTopMax = list.some(r => r.max === Infinity);
                const tone = toneOf(day);
                const isToday = day === todayDay;
                return (
                  <div key={day} className={`aki-day ${tone}${isToday ? ' is-today-card' : ''}`}>
                    <div className="aki-day-head">
                      <div className="aki-day-name">
                        <span className="aki-day-dot" />
                        <span>{day}{isToday ? ' · Today' : ''}</span>
                      </div>
                      <span className="aki-day-count">{list.length} slabs</span>
                    </div>

                    <div className="aki-day-body">
                      <div className="aki-slab-head">
                        <span>Min (₹)</span>
                        <span>Max (₹)</span>
                        <span>Incentive</span>
                        <span className="is-right">Act</span>
                      </div>

                      {list.length === 0 && <div className="aki-empty">No slabs yet — add one below.</div>}

                      <div className="aki-slab-list">
                        {list.map((r, index) => (
                          editing?.day === day && editing?.index === index ? (
                            <div key={index} className="aki-slab-row is-editing">
                              <input className="aki-input" value={editVal.min} onChange={e => setInput('min', e.target.value)} placeholder="Min" />
                              <input className="aki-input" value={editVal.max} onChange={e => setInput('max', e.target.value)} placeholder="Max" />
                              <input className="aki-input" value={editVal.incentive} onChange={e => setInput('incentive', e.target.value)} placeholder="Incentive" />
                              <span className="aki-slab-act">
                                <button type="button" className="aki-icon-btn is-save" onClick={saveEdit} title="Save"><Check size={14} /></button>
                                <button type="button" className="aki-icon-btn is-danger" onClick={() => setEditing(null)} title="Cancel"><X size={14} /></button>
                              </span>
                            </div>
                          ) : (
                            <div key={index} className="aki-slab-row">
                              <span className="aki-slab-min">₹{fmt(r.min)}</span>
                              <span className="aki-slab-max">{r.max === Infinity ? '∞' : `₹${fmt(r.max)}`}</span>
                              <span><span className="aki-slab-badge">₹{Number(r.incentive).toLocaleString('en-IN')}</span></span>
                              <span className="aki-slab-act">
                                <button type="button" className="aki-icon-btn" onClick={() => startEdit(day, index, r)} title="Edit slab"><Pencil size={13} /></button>
                                <button type="button" className="aki-icon-btn is-danger" onClick={() => removeSlab(day, index)} title="Remove slab"><Trash2 size={13} /></button>
                              </span>
                            </div>
                          )
                        ))}
                      </div>
                    </div>

                    <div className="aki-day-add">
                      <div className="aki-add-grid">
                        <input className="aki-add-input" value={nv.min} placeholder="Min"
                          onChange={e => setNewVal(prev => ({ ...prev, [day]: { ...prev[day], min: e.target.value } }))} />
                        <input className="aki-add-input" value={nv.max} placeholder={rTopMax ? 'Max' : '∞ (top)'}
                          onChange={e => setNewVal(prev => ({ ...prev, [day]: { ...prev[day], max: e.target.value } }))} />
                        <input className="aki-add-input" value={nv.incentive} placeholder="Incentive"
                          onChange={e => setNewVal(prev => ({ ...prev, [day]: { ...prev[day], incentive: e.target.value } }))} />
                      </div>
                      <button type="button" className="aki-add-btn" onClick={() => addSlab(day)}>
                        <Plus size={14} /> <span>Add slab</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="aki-sunday-note">
              <strong>Sunday slabs are locked.</strong>{' '}
              From 1 October 2026 a Sunday earns no AKI at all (coming in on a Sunday is voluntary). Any Sunday slabs saved earlier still apply to months before that date.
            </div>
          </div>

          {/* Incentive Rules */}
          <section className="aki-rules">
            <div className="aki-rules-head">
              <h3>Incentive Rules</h3>
              <p>Fixed calculation rules · shown for reference, not editable</p>
            </div>

            <div className="aki-rules-grid">
              {[
                { label: 'Monthly Incentive Over Target', value: overage },
                { label: 'AKI Payout (Existing Member)', value: '50%' },
                { label: 'AKI Payout (New Joiner)', value: '100%' },
                { label: 'New-Joiner Cutoff', value: '3 months' },
              ].map(rule => (
                <div key={rule.label} className="aki-rule-tile">
                  <div className="aki-rule-label">{rule.label}</div>
                  <div className="aki-rule-value">{rule.value}</div>
                </div>
              ))}
            </div>

            <div className="aki-rules-foot">
              <div className="aki-multipliers">
                <span className="aki-multipliers-label">Auto monthly target multipliers:</span>
                {[1, 2.5, 3].map((m, i) => (
                  <span key={i} className="aki-mult-pill">{m}× mo {i + 1}</span>
                ))}
              </div>
              <div className="aki-rules-actions">
                <button type="button" className="aki-btn-outline" onClick={resetAll} disabled={saving}>
                  <RotateCcw size={15} /> <span>Reset to defaults</span>
                </button>
                <button type="button" className="aki-btn-primary" onClick={saveAll} disabled={saving}>
                  <Save size={16} /> <span>{saving ? 'Saving…' : 'Save changes'}</span>
                </button>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
