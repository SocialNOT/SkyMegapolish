/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/

export type SoundType = 'place' | 'demolish' | 'success' | 'error' | 'click';

let audioCtx: AudioContext | null = null;

const getCtx = () => {
    if (!audioCtx) {
        audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    return audioCtx;
}

export const playSound = (type: SoundType) => {
    try {
        const ctx = getCtx();
        // Resume context if suspended (browser autoplay policy)
        if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
        }

        const t = ctx.currentTime;
        
        if (type === 'success') {
            // Major triad arpeggio (C5, E5, G5)
            const notes = [523.25, 659.25, 783.99]; 
            notes.forEach((freq, i) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.connect(gain);
                gain.connect(ctx.destination);
                
                osc.type = 'sine';
                osc.frequency.value = freq;
                
                const start = t + i * 0.08;
                const duration = 0.4;
                
                gain.gain.setValueAtTime(0, start);
                gain.gain.linearRampToValueAtTime(0.1, start + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
                
                osc.start(start);
                osc.stop(start + duration);
            });
            return;
        }

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        switch (type) {
            case 'place':
                // "Bloop" sound - rising pitch sine
                osc.type = 'sine';
                osc.frequency.setValueAtTime(400, t);
                osc.frequency.exponentialRampToValueAtTime(800, t + 0.1);
                
                gain.gain.setValueAtTime(0.1, t);
                gain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
                
                osc.start(t);
                osc.stop(t + 0.1);
                break;

            case 'demolish':
                // "Crumble" - low frequency sawtooth with pitch drop
                osc.type = 'sawtooth';
                osc.frequency.setValueAtTime(150, t);
                osc.frequency.exponentialRampToValueAtTime(50, t + 0.15);
                
                gain.gain.setValueAtTime(0.08, t);
                gain.gain.linearRampToValueAtTime(0, t + 0.15);
                
                osc.start(t);
                osc.stop(t + 0.15);
                break;

            case 'error':
                // "Buzz" - square wave
                osc.type = 'square';
                osc.frequency.setValueAtTime(150, t);
                osc.frequency.linearRampToValueAtTime(100, t + 0.1);
                
                gain.gain.setValueAtTime(0.05, t);
                gain.gain.linearRampToValueAtTime(0, t + 0.1);
                
                osc.start(t);
                osc.stop(t + 0.1);
                break;
                
            case 'click':
                // Subtle UI click
                osc.type = 'sine';
                osc.frequency.setValueAtTime(800, t);
                gain.gain.setValueAtTime(0.02, t);
                gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
                osc.start(t);
                osc.stop(t + 0.05);
                break;
        }
    } catch (e) {
        console.warn("Audio play failed", e);
    }
};
