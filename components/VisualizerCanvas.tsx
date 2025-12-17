import React, { useRef, useEffect, forwardRef, useImperativeHandle } from 'react';
import { LyricLine, Scene } from '../types';

interface VisualizerCanvasProps {
  lyrics: LyricLine[];
  scenes: Scene[];
  currentTime: number;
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
  scenes,
  currentTime,
  width,
  height,
  isPlaying,
  analyser,
}, ref) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  
  // Refs for animation loop
  const currentTimeRef = useRef(currentTime);
  const lyricsRef = useRef(lyrics);
  const scenesRef = useRef(scenes);
  const analyserRef = useRef(analyser);

  useImperativeHandle(ref, () => ({
    getCanvas: () => canvasRef.current,
  }));

  // Sync refs
  useEffect(() => { currentTimeRef.current = currentTime; }, [currentTime]);
  useEffect(() => { lyricsRef.current = lyrics; }, [lyrics]);
  useEffect(() => { scenesRef.current = scenes; }, [scenes]);
  useEffect(() => { analyserRef.current = analyser; }, [analyser]);

  // Preload Images logic
  useEffect(() => {
    scenes.forEach(scene => {
        if (scene.imageUrl && !imageCacheRef.current.has(scene.imageUrl)) {
            const img = new Image();
            img.crossOrigin = "anonymous";
            img.src = scene.imageUrl;
            imageCacheRef.current.set(scene.imageUrl, img);
        }
    });
  }, [scenes]);

  // Animation Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId: number;

    const render = () => {
      const w = canvas.width;
      const h = canvas.height;
      const t = currentTimeRef.current;
      
      // --- 1. Audio Analysis ---
      let bassScale = 1.0;
      let frequencyData: Uint8Array | null = null;
      let bufferLength = 0;

      if (analyserRef.current) {
          const activeAnalyser = analyserRef.current;
          bufferLength = activeAnalyser.frequencyBinCount;
          frequencyData = new Uint8Array(bufferLength);
          activeAnalyser.getByteFrequencyData(frequencyData);
          
          let bassEnergy = 0;
          for(let i=0; i<8; i++) bassEnergy += frequencyData[i];
          bassEnergy /= 8;
          bassScale = 1.0 + (bassEnergy / 255) * 0.08; 
      }

      // --- 2. Background Rendering (Crossfade) ---
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);

      // Find current and next scene
      const currentSceneIndex = scenesRef.current.reduce((acc, scene, idx) => {
          return t >= scene.time ? idx : acc;
      }, 0);
      
      const currentScene = scenesRef.current[currentSceneIndex];
      const nextScene = scenesRef.current[currentSceneIndex + 1];

      const drawImage = (scene: Scene, alpha: number, scale: number) => {
          if (!scene.imageUrl) return;
          const img = imageCacheRef.current.get(scene.imageUrl);
          if (!img || !img.complete) return;

          const ratio = Math.max(w / img.width, h / img.height);
          const scaledW = img.width * ratio * scale;
          const scaledH = img.height * ratio * scale;
          const x = (w - scaledW) / 2;
          const y = (h - scaledH) / 2;

          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.drawImage(img, 0, 0, img.width, img.height, x, y, scaledW, scaledH);
          ctx.restore();
      };

      // Base layer
      if (currentScene) {
        drawImage(currentScene, 1, bassScale);
      }

      // Crossfade layer
      // If we are within 2 seconds of the NEXT scene, start fading it in? 
      // Actually, standard music video logic: Cut or swift fade AT the timestamp.
      // Let's do a smooth fade starting AT the timestamp of the new scene? No, that delays it.
      // Let's do a fade where the previous scene lingers.
      
      // Simpler approach: If t < currentScene.time + 2.0, fade current in? 
      // Better: We are always in 'currentScene'. 
      // Check transition from previous?
      // Let's implement fade based on "time since scene started".
      
      if (currentScene) {
          const timeSinceStart = t - currentScene.time;
          const fadeDuration = 1.5;
          
          if (timeSinceStart < fadeDuration && currentSceneIndex > 0) {
              // We just switched. Draw previous scene underneath?
              // Actually, we already cleared.
              // We should draw Previous Scene at opacity 1, then Current Scene at opacity (time/duration).
              
              const prevScene = scenesRef.current[currentSceneIndex - 1];
              if (prevScene) {
                 // Re-draw previous fully first (overwrite the 'Base layer' logic above effectively)
                 drawImage(prevScene, 1, bassScale); // Pulse the old one too for continuity
                 // Draw new one with fade
                 drawImage(currentScene, timeSinceStart / fadeDuration, bassScale);
              }
          }
      }

      // Overlay
      ctx.fillStyle = 'rgba(15, 23, 42, 0.6)';
      ctx.fillRect(0, 0, w, h);

      // --- 3. Spectrum ---
      if (frequencyData) {
        const barCount = 64; 
        const step = Math.floor(bufferLength / barCount);
        const barWidth = w / barCount;

        for (let i = 0; i < barCount; i++) {
          let value = 0;
          for(let j = 0; j < step; j++) value += frequencyData[i * step + j];
          value /= step;

          const barHeight = (value / 255) * (h * 0.3); 
          if (barHeight > 0) {
              const x = i * barWidth;
              const y = h - barHeight;
              const grad = ctx.createLinearGradient(0, h, 0, y);
              grad.addColorStop(0, 'rgba(129, 140, 248, 0.8)'); 
              grad.addColorStop(1, 'rgba(192, 132, 252, 0.0)'); 
              ctx.fillStyle = grad;
              ctx.fillRect(x, y, barWidth - 2, barHeight);
          }
        }
      }

      // --- 4. Lyrics ---
      const activeLyricIdx = lyricsRef.current.findIndex((l, i, arr) => {
          const next = arr[i + 1];
          return t >= l.time && (!next || t < next.time);
      });

      const centerY = h / 2;
      const lineHeight = 55;
      
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      
      for (let i = activeLyricIdx - 2; i <= activeLyricIdx + 2; i++) {
        if (i < 0 || i >= lyricsRef.current.length) continue;
        const line = lyricsRef.current[i];
        const offset = i - activeLyricIdx;
        const y = centerY + (offset * lineHeight * 1.4);
        
        // Detailed Active Style
        if (i === activeLyricIdx) {
             const scale = 1.0 + (bassScale - 1) * 2; // subtle text pulse
             
             ctx.save();
             ctx.translate(w/2, y);
             ctx.scale(scale, scale);
             
             // Glow
             ctx.shadowColor = 'rgba(250, 204, 21, 0.8)'; // Yellow-400
             ctx.shadowBlur = 25;
             ctx.fillStyle = '#fef08a'; // Yellow-200
             ctx.font = '800 48px Inter, sans-serif';
             ctx.fillText(line.text, 0, 0);
             
             ctx.restore();
        } else {
             ctx.save();
             ctx.translate(w/2, y);
             ctx.fillStyle = `rgba(255, 255, 255, ${0.3 - Math.abs(offset)*0.1})`;
             ctx.font = '600 36px Inter, sans-serif';
             ctx.fillText(line.text, 0, 0);
             ctx.restore();
        }
      }

      animationFrameId = requestAnimationFrame(render);
    };

    render();
    return () => cancelAnimationFrame(animationFrameId);
  }, [width, height]); 

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      className="w-full h-full object-cover"
    />
  );
});

VisualizerCanvas.displayName = 'VisualizerCanvas';

export default VisualizerCanvas;
