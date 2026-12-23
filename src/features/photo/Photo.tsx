import { addAfterEffect, useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { ROOMS } from '../../core/rooms';
import { t } from '../../shared/i18n/id';
import { useStore } from '../../state/store';
import { play } from '../audio/audio';
import { bus } from '../interact/bus';

/**
 * Photo mode: "Ambil foto" saves the next frame as PNG. It is read right after the normal render, in the same
 * task: rendering once more by hand skipped the colour step of the post-processing and saved a different picture.
 */
export function Photo() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    let wanted = false;
    const off = bus.on('capture', () => { wanted = true; });
    const stop = addAfterEffect(() => {
      if (!wanted) return;
      wanted = false;
      const st = useStore.getState();
      const place = st.variant === 'eksisting' ? t.oldHouse : ROOMS.find((r) => r.id === st.room)?.name ?? t.street;
      gl.domElement.toBlob((blob) => {
        if (!blob) return st.set({ notice: t.photoFailed });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `Rumah - ${place} - ${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        st.set({ notice: t.photoSaved });
      }, 'image/png');
      play('click', 0.8);
    });
    return () => { off(); stop(); };
  }, [gl]);
  return null;
}
