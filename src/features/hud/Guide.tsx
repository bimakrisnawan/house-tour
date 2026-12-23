import { useEffect, useRef, useState } from 'react';
import { t } from '../../shared/i18n/id';
import { useStore } from '../../state/store';
import { input, progress } from '../player/input';
import { runtime } from '../scene/registry';
import { touch } from './useMedia';

/** First-visit guide: one instruction at a time. Doing it is what moves on; there is no "next" to click through. */
export function Guide() {
  const step = useStore((s) => s.guide);
  const set = useStore((s) => s.set);
  const [ok, setOk] = useState(false);
  const from = useRef({ looked: 0, walked: 0, used: '', room: '' as string | null });

  useEffect(() => { // once per visitor, after the opening glide
    if (useStore.getState().guided) return;
    const id = setTimeout(() => set({ guide: 0 }), 2400);
    return () => clearTimeout(id);
  }, [set]);

  useEffect(() => {
    if (step === null) return;
    const steps = t.guideSteps.length;
    if (step >= steps) { const id = setTimeout(() => set({ guide: null, guided: true }), 2200); return () => clearTimeout(id); }
    const used = () => { const st = useStore.getState(); return JSON.stringify([(runtime[st.variant]?.interactives ?? []).map((i) => i.open), st.lamps]); };
    from.current = { looked: progress.looked, walked: progress.walked, used: used(), room: useStore.getState().room };
    setOk(false);
    let next = 0;
    const id = setInterval(() => {
      const f = from.current;
      const done = [
        progress.looked - f.looked > 120,
        progress.walked - f.walked > 0.8 && !input.walkTo,
        used() !== f.used,
        useStore.getState().room !== f.room && progress.walked - f.walked < 0.5 || useStore.getState().travelling,
      ][step];
      if (!done) return;
      clearInterval(id); setOk(true);
      next = window.setTimeout(() => set({ guide: step + 1 }), 650);
    }, 120);
    return () => { clearInterval(id); clearTimeout(next); };
  }, [step, set]);

  if (step === null) return null;
  const steps = touch ? t.guideStepsTouch : t.guideSteps;
  const s = steps[step];
  return (
    <section className="panel guide" aria-label={t.guideTitle}>
      <div role="status" aria-live="polite">
        <b>{s ? s[0] : t.guideDone}</b>
        {s && <p className="label">{s[1]}</p>}
      </div>
      {s && <button type="button" className="btn-text" onClick={() => set({ guide: null, guided: true })}>{t.guideSkip}</button>}
      <ol className="guide-dots" aria-hidden="true">{steps.map((_, i) => <li key={i} className={i < step || (i === step && ok) ? 'did' : i === step ? 'now' : ''} />)}</ol>
    </section>
  );
}
