import { useEffect, useId, useRef, useState } from 'react';
import { ASPECT_RATIOS, EDITOR_MAX_EDGE } from '../../../domain/editor/editorRules';
import { ADJUSTMENTS, FILTERS, renderEdits } from '../../../domain/editor/pixelOps';
import { computeResize } from '../../../domain/editor/raster';
import { Icon } from '../common/Icon';

function PanelTitle({ children, hint }) {
  return (
    <div className="editor-panel__head">
      <h2 className="editor-panel__title">{children}</h2>
      {hint && <p className="editor-panel__hint">{hint}</p>}
    </div>
  );
}

export function CropPanel({ ratioKey, onRatio, rect, onApply, onCancel, disabled }) {
  return (
    <section aria-label="Cắt ảnh">
      <PanelTitle hint="Kéo khung hoặc các góc trên ảnh để chọn vùng giữ lại.">Cắt ảnh</PanelTitle>
      <div className="chip-group" role="group" aria-label="Tỷ lệ khung">
        {ASPECT_RATIOS.map((r) => (
          <button
            key={r.key}
            type="button"
            className="chip-btn"
            aria-pressed={ratioKey === r.key}
            onClick={() => onRatio(r.key)}
            disabled={disabled}
          >
            {r.label}
          </button>
        ))}
      </div>
      <p className="editor-panel__meta">
        Vùng chọn: {rect.width} × {rect.height} px
      </p>
      <div className="editor-panel__actions">
        <button type="button" className="btn btn--primary" onClick={onApply} disabled={disabled}>
          <Icon name="check" size={18} />
          Áp dụng
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={disabled}>
          Hủy
        </button>
      </div>
    </section>
  );
}

export function TransformPanel({ onRotate, onFlip, disabled }) {
  return (
    <section aria-label="Xoay và lật">
      <PanelTitle>Xoay và lật</PanelTitle>
      <div className="tool-grid">
        <button type="button" className="tool-tile" onClick={() => onRotate('left')} disabled={disabled}>
          <Icon name="rotateLeft" />
          Xoay trái 90°
        </button>
        <button type="button" className="tool-tile" onClick={() => onRotate('right')} disabled={disabled}>
          <Icon name="rotateRight" />
          Xoay phải 90°
        </button>
        <button type="button" className="tool-tile" onClick={() => onFlip('horizontal')} disabled={disabled}>
          <Icon name="flipH" />
          Lật ngang
        </button>
        <button type="button" className="tool-tile" onClick={() => onFlip('vertical')} disabled={disabled}>
          <Icon name="flipV" />
          Lật dọc
        </button>
      </div>
    </section>
  );
}

/** Đổi kích thước theo pixel. Khóa tỷ lệ: sửa một cạnh, cạnh kia tự tính theo tỷ lệ ảnh hiện tại. */
export function ResizePanel({ width, height, onApply, disabled }) {
  const [form, setForm] = useState({ width, height, lock: true });
  const ids = { w: useId(), h: useId(), lock: useId() };
  const update = (changed, value) => {
    if (value === '') {
      setForm({ ...form, [changed]: '' }); // đang gõ: chưa tính
      return;
    }
    const n = Number(value);
    const next = form.lock
      ? computeResize({ width, height }, { width: changed === 'width' ? n : form.width, height: changed === 'height' ? n : form.height, lockRatio: true, changed, maxEdge: EDITOR_MAX_EDGE })
      : { width: changed === 'width' ? n : form.width, height: changed === 'height' ? n : form.height };
    setForm({ ...form, ...next });
  };
  const valid = Number.isInteger(form.width) && Number.isInteger(form.height) && form.width >= 1 && form.height >= 1;
  return (
    <section aria-label="Kích thước">
      <PanelTitle hint={`Hiện tại: ${width} × ${height} px`}>Kích thước</PanelTitle>
      <div className="field-row">
        <label className="field" htmlFor={ids.w}>
          <span className="field__label">Rộng (px)</span>
          <input id={ids.w} className="field__input" type="number" min={1} max={EDITOR_MAX_EDGE} value={form.width} onChange={(e) => update('width', e.target.value)} disabled={disabled} />
        </label>
        <label className="field" htmlFor={ids.h}>
          <span className="field__label">Cao (px)</span>
          <input id={ids.h} className="field__input" type="number" min={1} max={EDITOR_MAX_EDGE} value={form.height} onChange={(e) => update('height', e.target.value)} disabled={disabled} />
        </label>
      </div>
      <label className="check" htmlFor={ids.lock}>
        <input id={ids.lock} type="checkbox" checked={form.lock} onChange={(e) => setForm({ ...form, lock: e.target.checked })} disabled={disabled} />
        Khóa tỷ lệ khung hình
      </label>
      <div className="editor-panel__actions">
        <button type="button" className="btn btn--primary" onClick={() => onApply(form.width, form.height)} disabled={disabled || !valid}>
          <Icon name="check" size={18} />
          Áp dụng
        </button>
      </div>
    </section>
  );
}

/** Thanh trượt điều chỉnh: kéo => xem trước ngay (onDraft); thả => ghi một bước Undo (onCommit). */
export function AdjustPanel({ adjustments, onDraft, onCommit, onResetAll, disabled }) {
  return (
    <section aria-label="Điều chỉnh">
      <PanelTitle>Điều chỉnh</PanelTitle>
      <div className="slider-list">
        {ADJUSTMENTS.map((def) => (
          <AdjustSlider key={def.key} def={def} value={adjustments[def.key]} onDraft={onDraft} onCommit={onCommit} disabled={disabled} />
        ))}
      </div>
      <div className="editor-panel__actions">
        <button type="button" className="btn btn--ghost" onClick={onResetAll} disabled={disabled}>
          <Icon name="refresh" size={18} />
          Đặt lại điều chỉnh
        </button>
      </div>
    </section>
  );
}

function AdjustSlider({ def, value, onDraft, onCommit, disabled }) {
  const id = useId();
  return (
    <div className="slider">
      <div className="slider__head">
        <label htmlFor={id}>{def.label}</label>
        <output htmlFor={id}>
          {value > 0 && def.min < 0 ? `+${value}` : value}
          {def.unit ?? ''}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={def.min}
        max={def.max}
        step={def.step}
        value={value}
        disabled={disabled}
        onChange={(e) => onDraft(def.key, Number(e.target.value))}
        onPointerUp={onCommit}
        onKeyUp={onCommit}
        onBlur={onCommit}
        onDoubleClick={() => {
          onDraft(def.key, 0);
          onCommit();
        }}
      />
    </div>
  );
}

/** Bộ lọc: mỗi ô là ảnh thu nhỏ đã được xử lý pixel THẬT bằng đúng bộ lọc đó. */
export function FilterPanel({ thumb, adjustments, filter, onSelect, paint, disabled }) {
  return (
    <section aria-label="Bộ lọc">
      <PanelTitle>Bộ lọc</PanelTitle>
      <div className="filter-grid">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" className="filter-tile" aria-pressed={filter === f.key} onClick={() => onSelect(f.key)} disabled={disabled}>
            <FilterThumb thumb={thumb} adjustments={adjustments} filter={f.key} paint={paint} />
            <span>{f.label}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function FilterThumb({ thumb, adjustments, filter, paint }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!ref.current || !thumb) return undefined;
    const id = requestAnimationFrame(() => paint(ref.current, renderEdits(thumb.raster, { adjustments, filter }, { scale: thumb.scale })));
    return () => cancelAnimationFrame(id);
  }, [thumb, adjustments, filter, paint]);
  return <canvas ref={ref} className="filter-tile__thumb" aria-hidden="true" />;
}
