import React, { useRef, useEffect, forwardRef, useImperativeHandle } from 'react';
import { LyricLine } from '../types';

interface VisualizerCanvasProps {
  lyrics: LyricLine[];
  currentTime: number;
  backgroundImage: string | null;
  width: number;
  height: number;
  isPlaying: boolean;
  analyser: AnalyserNode | null;
}

export interface VisualizerHandle {
  getCanvas: () => HTMLCanvasElement | null;
}

const VisualizerCanvas = forwardRef<VisualizerHandle, VisualizerCanvasProps>(({
  lyrics,
  currentTime,
  backgroundImage,
  width,
  height,
  isPlaying,
  analyser,
}, ref) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bgImageRef = useRef<HTMLImageElement | null>(null);
  
  // Refs to access latest props inside animation loop without restarting it
  const currentTimeRef = useRef(currentTime);
  const lyricsRef = useRef(lyrics);
  const analyserRef = useRef(analyser);

  useImperativeHandle(ref, () => ({
    getCanvas: () => canvasRef.current,
  }));

  // Update refs when props change
  useEffect(() => { currentTimeRef.current = currentTime; }, [currentTime]);
  useEffect(() => { lyricsRef.current = lyrics; }, [lyrics]);
  useEffect(() => { analyserRef.current = analyser; }, [analyser]);

  // Load background image
  useEffect(() => {
    if (backgroundImage) {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = backgroundImage;
      img.onload = () => {
        bgImageRef.current = img;
      };
    } else {
      bgImageRef.current = null;
    }
  }, [backgroundImage]);

  // Main Animation Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId: number;

    const render = () => {
      const w = canvas.width;
      const h = canvas.height;
      
      // Get Audio Data for pulsing effect
      const activeAnalyser = analyserRef.current;
      let bassScale = 1.0;
      let frequencyData: Uint8Array | null = null;
      let bufferLength = 0;

      if (activeAnalyser) {
          bufferLength = activeAnalyser.frequencyBinCount;
          frequencyData = new Uint8Array(bufferLength);
          activeAnalyser.getByteFrequencyData(frequencyData);
          
          // Calculate Bass Energy (first ~10 bins usually cover sub-bass/bass with fftSize 256)
          let bassEnergy = 0;
          const bassBins = 8; 
          for(let i=0; i<bassBins; i++) {
              bassEnergy += frequencyData[i];
          }
          bassEnergy = bassEnergy / bassBins; // Average 0-255
          
          // Map to scale: 1.0 (silent) to 1.05 (loud)
          bassScale = 1.0 + (bassEnergy / 255) * 0.05; 
      }

      // 1. Clear & Background with Pulse
      ctx.clearRect(0, 0, w, h);

      if (bgImageRef.current) {
        const img = bgImageRef.current;
        const ratio = Math.max(w / img.width, h / img.height);
        
        // Scale math to zoom from center
        const scaledWidth = img.width * ratio * bassScale;
        const scaledHeight = img.height * ratio * bassScale;
        const centerShift_x = (w - scaledWidth) / 2;
        const centerShift_y = (h - scaledHeight) / 2;
        
        ctx.save();
        ctx.globalAlpha = 1;
        ctx.drawImage(
          img, 
          0, 0, img.width, img.height,
          centerShift_x, centerShift_y, scaledWidth, scaledHeight
        );
        ctx.restore();
        
        // Dark overlay
        ctx.fillStyle = 'rgba(15, 23, 42, 0.7)'; // Slate-950 with opacity
        ctx.fillRect(0, 0, w, h);
      } else {
        // Gradient Background
        const gradient = ctx.createLinearGradient(0, 0, w, h);
        gradient.addColorStop(0, '#1e1b4b'); // indigo-950
        gradient.addColorStop(1, '#312e81'); // indigo-900
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, w, h);
      }

      // 2. Audio Visualizer (Spectrum)
      if (frequencyData && bufferLength > 0) {
        // We'll draw a mirrored spectrum at the bottom
        const barCount = 64; 
        const step = Math.floor(bufferLength / barCount);
        const barWidth = w / barCount;

        for (let i = 0; i < barCount; i++) {
          let value = 0;
          for(let j = 0; j < step; j++) {
              value += frequencyData[i * step + j];
          }
          value = value / step;

          const barHeight = (value / 255) * (h * 0.4); 
          
          if (barHeight > 0) {
              const x = i * barWidth;
              const y = h - barHeight;

              const grad = ctx.createLinearGradient(0, h, 0, y);
              grad.addColorStop(0, 'rgba(99, 102, 241, 0.9)'); 
              grad.addColorStop(1, 'rgba(168, 85, 247, 0.1)'); 

              ctx.fillStyle = grad;
              ctx.shadowBlur = 15;
              ctx.shadowColor = 'rgba(99, 102, 241, 0.5)';
              
              ctx.fillRect(x, y, barWidth - 2, barHeight);
              ctx.shadowBlur = 0;
          }
        }
      }

      // 3. Lyrics
      const currentT = currentTimeRef.current;
      const currentLyrics = lyricsRef.current;
      
      let activeIndex = -1;
      for (let i = 0; i < currentLyrics.length; i++) {
        if (currentT >= currentLyrics[i].time) {
          activeIndex = i;
        } else {
          break;
        }
      }

      const centerY = h / 2;
      const lineHeight = 60;

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const range = 3;
      
      for (let i = activeIndex - range; i <= activeIndex + range; i++) {
        if (i < 0 || i >= currentLyrics.length) continue;

        const line = currentLyrics[i];
        const offset = i - activeIndex;
        
        const y = centerY + (offset * lineHeight * 1.5);
        
        let alpha = 0.3;
        let scale = 0.8;
        let glow = false;
        let fillColor = `rgba(255, 255, 255, ${alpha})`;
        let shadowColor = 'transparent';

        if (i === activeIndex) {
          alpha = 1;
          // Add a bit of pulse to the text too based on bass
          scale = 1.4 * (1 + (bassScale - 1) * 2); 
          glow = true;
          fillColor = '#fde047'; 
          shadowColor = '#d97706'; 
        } else if (Math.abs(offset) === 1) {
          alpha = 0.6;
          scale = 0.95;
          fillColor = `rgba(255, 255, 255, ${alpha})`;
        } else {
            fillColor = `rgba(255, 255, 255, ${alpha})`;
        }

        ctx.save();
        ctx.translate(w / 2, y);
        ctx.scale(scale, scale);
        
        ctx.font = `bold ${40}px Inter, sans-serif`;
        
        if (glow) {
          ctx.shadowColor = shadowColor; 
          ctx.shadowBlur = 30;
          ctx.fillStyle = fillColor;
        } else {
          ctx.fillStyle = fillColor;
          ctx.shadowBlur = 0;
        }

        ctx.fillText(line.text, 0, 0);
        ctx.restore();
      }
      
      animationFrameId = requestAnimationFrame(render);
    };

    render();

    return () => {
      cancelAnimationFrame(animationFrameId);
    };
  }, [width, height]); 

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      className="max-w-full h-auto rounded-lg shadow-2xl border border-slate-700 bg-slate-950"
    />
  );
});

VisualizerCanvas.displayName = 'VisualizerCanvas';

export default VisualizerCanvas;
