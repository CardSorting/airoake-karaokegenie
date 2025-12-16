import React, { useRef, useEffect, forwardRef, useImperativeHandle } from 'react';
import { LyricLine } from '../types';

interface VisualizerCanvasProps {
  lyrics: LyricLine[];
  currentTime: number;
  backgroundImage: string | null;
  width: number;
  height: number;
  isPlaying: boolean;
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
}, ref) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bgImageRef = useRef<HTMLImageElement | null>(null);

  useImperativeHandle(ref, () => ({
    getCanvas: () => canvasRef.current,
  }));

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

  // Main Draw Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // We can use requestAnimationFrame for smooth UI, 
    // but the parent controlling 'currentTime' triggers re-renders.
    // Ideally, for a visualizer, we might want an internal loop, 
    // but React state 'currentTime' is fine for this karaoke simplicity (20-60fps).
    
    // Clear
    ctx.clearRect(0, 0, width, height);

    // Draw Background
    if (bgImageRef.current) {
      // simple cover fit
      const img = bgImageRef.current;
      const ratio = Math.max(width / img.width, height / img.height);
      const centerShift_x = (width - img.width * ratio) / 2;
      const centerShift_y = (height - img.height * ratio) / 2;
      
      ctx.globalAlpha = 1;
      ctx.drawImage(
        img, 
        0, 0, img.width, img.height,
        centerShift_x, centerShift_y, img.width * ratio, img.height * ratio
      );
      
      // Dark overlay for readability
      ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
      ctx.fillRect(0, 0, width, height);
    } else {
      // Default gradient
      const gradient = ctx.createLinearGradient(0, 0, width, height);
      gradient.addColorStop(0, '#1e1b4b'); // indigo-950
      gradient.addColorStop(1, '#312e81'); // indigo-900
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);
    }

    // Draw Text
    // Find active line
    let activeIndex = -1;
    for (let i = 0; i < lyrics.length; i++) {
      if (currentTime >= lyrics[i].time) {
        activeIndex = i;
      } else {
        break;
      }
    }

    const centerY = height / 2;
    const lineHeight = 60;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Draw visible lines (e.g., 2 before, 2 after)
    const range = 3;
    
    for (let i = activeIndex - range; i <= activeIndex + range; i++) {
      if (i < 0 || i >= lyrics.length) continue;

      const line = lyrics[i];
      const offset = i - activeIndex;
      const y = centerY + (offset * lineHeight * 1.5);
      
      // Animate transition slightly
      // A more advanced visualizer would interpolate 'y' based on exact time
      
      let alpha = 0.3;
      let scale = 0.8;
      let glow = false;

      if (i === activeIndex) {
        alpha = 1;
        scale = 1.2;
        glow = true;
      } else if (Math.abs(offset) === 1) {
        alpha = 0.6;
        scale = 0.9;
      }

      ctx.save();
      ctx.translate(width / 2, y);
      ctx.scale(scale, scale);
      
      ctx.font = `bold ${40}px Inter, sans-serif`;
      
      if (glow) {
        ctx.shadowColor = '#a5b4fc'; // indigo-300
        ctx.shadowBlur = 20;
        ctx.fillStyle = '#ffffff';
      } else {
        ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
        ctx.shadowBlur = 0;
      }

      ctx.fillText(line.text, 0, 0);
      ctx.restore();
    }

    // Progress Bar at bottom
    /*
    const progress = Math.min(currentTime / (lyrics[lyrics.length-1]?.time + 10 || 180), 1); // rough estimate if duration unknown
    ctx.fillStyle = '#4f46e5';
    ctx.fillRect(0, height - 10, width * progress, 10);
    */

  }, [currentTime, lyrics, backgroundImage, width, height]);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      className="max-w-full h-auto rounded-lg shadow-2xl border border-slate-700"
    />
  );
});

VisualizerCanvas.displayName = 'VisualizerCanvas';

export default VisualizerCanvas;
