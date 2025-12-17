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

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  life: number;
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
  const particlesRef = useRef<Particle[]>([]);
  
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

  // Initialize particles
  useEffect(() => {
    if (particlesRef.current.length === 0) {
      for (let i = 0; i < 150; i++) {
        particlesRef.current.push({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 0.5,
          vy: -(Math.random() * 0.5 + 0.2),
          size: Math.random() * 2 + 0.5,
          alpha: Math.random() * 0.5 + 0.1,
          life: Math.random() * 100
        });
      }
    }
  }, [width, height]);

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
          // Focus on sub-bass/bass frequencies (bins 0-10 approx for fft 256)
          for(let i=0; i<8; i++) bassEnergy += frequencyData[i];
          bassEnergy /= 8;
          bassScale = 1.0 + (bassEnergy / 255) * 0.15; 
      }

      // --- 2. Background Rendering (Crossfade + Ken Burns) ---
      ctx.fillStyle = '#050505'; // Darker base
      ctx.fillRect(0, 0, w, h);

      // Find current and next scene
      const currentSceneIndex = scenesRef.current.reduce((acc, scene, idx) => {
          return t >= scene.time ? idx : acc;
      }, 0);
      
      const currentScene = scenesRef.current[currentSceneIndex];
      
      const drawSceneLayer = (scene: Scene, opacity: number, timeOffset: number, index: number) => {
          if (!scene.imageUrl) return;
          const img = imageCacheRef.current.get(scene.imageUrl);
          if (!img || !img.complete) return;

          // Ken Burns Effect Calculation
          // Use scene index to alternate zoom direction
          const duration = 20; // Assume 20s movement cycle if undefined
          const progress = (timeOffset % duration) / duration;
          const zoomFactor = 0.15; // 15% zoom
          
          let scale = 1.0;
          let tx = 0;
          let ty = 0;

          // Deterministic movement based on scene index parity
          if (index % 2 === 0) {
              // Zoom In + Pan Right
              scale = 1.0 + (progress * zoomFactor); 
              tx = -(progress * (w * 0.05)); 
          } else {
              // Zoom Out (Start zoomed in) + Pan Left
              scale = (1.0 + zoomFactor) - (progress * zoomFactor);
              tx = -( (1-progress) * (w * 0.05));
          }
          
          // Apply Audio Reactivity to Scale (Pulse)
          scale *= bassScale;

          const ratio = Math.max(w / img.width, h / img.height);
          const scaledW = img.width * ratio * scale;
          const scaledH = img.height * ratio * scale;
          
          // Center then apply pan
          const x = (w - scaledW) / 2 + tx;
          const y = (h - scaledH) / 2 + ty;

          ctx.save();
          ctx.globalAlpha = opacity;
          ctx.drawImage(img, 0, 0, img.width, img.height, x, y, scaledW, scaledH);
          ctx.restore();
      };

      if (currentScene) {
          const timeInScene = t - currentScene.time;
          const fadeDuration = 2.0;

          // If we just transitioned, we need to crossfade from previous
          if (currentSceneIndex > 0 && timeInScene < fadeDuration) {
              const prevScene = scenesRef.current[currentSceneIndex - 1];
              // Draw previous scene fading out
              // Important: Prev scene continues its own movement trajectory
              const prevTimeInScene = t - prevScene.time;
              drawSceneLayer(prevScene, 1.0, prevTimeInScene, currentSceneIndex - 1);
              
              // Draw current scene fading in
              drawSceneLayer(currentScene, timeInScene / fadeDuration, timeInScene, currentSceneIndex);
          } else {
              // Just draw current scene
              drawSceneLayer(currentScene, 1.0, timeInScene, currentSceneIndex);
          }
      }

      // --- 3. Particles ---
      ctx.globalCompositeOperation = 'screen'; // Make particles glow
      particlesRef.current.forEach(p => {
          // Update
          p.y += p.vy * bassScale; // Move faster with bass
          p.x += p.vx;
          p.life -= 0.1;

          if (p.y < -10) {
              p.y = h + 10;
              p.x = Math.random() * w;
          }
          if (p.x < 0) p.x = w;
          if (p.x > w) p.x = 0;

          // Draw
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (bassScale * 0.8 + 0.2), 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255, 220, 150, ${p.alpha})`; // Gold dust
          ctx.fill();
      });
      ctx.globalCompositeOperation = 'source-over'; // Reset

      // --- 4. Vignette & Film Grain Overlay ---
      // Simple vignette gradient
      const gradient = ctx.createRadialGradient(w / 2, h / 2, h * 0.3, w / 2, h / 2, h * 0.85);
      gradient.addColorStop(0, 'rgba(0,0,0,0)');
      gradient.addColorStop(1, 'rgba(0,0,0,0.6)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, w, h);

      // --- 5. Spectrum ---
      if (frequencyData) {
        const barCount = 120; // More bars for smoother look
        const step = Math.floor(bufferLength / barCount);
        const barWidth = w / barCount;

        for (let i = 0; i < barCount; i++) {
          let value = 0;
          for(let j = 0; j < step; j++) value += frequencyData[i * step + j];
          value /= step;

          // Smooth quadratic falloff for height
          const barHeight = Math.pow((value / 255), 1.5) * (h * 0.25); 
          
          if (barHeight > 1) {
              const x = i * barWidth;
              const y = h - barHeight;
              
              // Main Bar
              ctx.fillStyle = `rgba(255, 255, 255, 0.3)`;
              ctx.fillRect(x, y, barWidth - 1, barHeight);
              
              // Reflection
              ctx.fillStyle = `rgba(255, 255, 255, 0.05)`;
              ctx.fillRect(x, h, barWidth - 1, barHeight * 0.5); // Extend downwards? Canvas clips, so this won't show unless we move baseline up.
          }
        }
      }

      // --- 6. Cinematic Lyrics ---
      const activeLyricIdx = lyricsRef.current.findIndex((l, i, arr) => {
          const next = arr[i + 1];
          return t >= l.time && (!next || t < next.time);
      });

      const centerY = h / 2;
      const lineHeight = 65; // Increased line height
      
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      
      // Draw multiple lines
      for (let i = activeLyricIdx - 2; i <= activeLyricIdx + 2; i++) {
        if (i < 0 || i >= lyricsRef.current.length) continue;
        const line = lyricsRef.current[i];
        const offset = i - activeLyricIdx;
        const y = centerY + (offset * lineHeight * 1.5);
        
        if (i === activeLyricIdx) {
             const scale = 1.0 + (bassScale - 1) * 0.15; // Text pulse
             
             ctx.save();
             ctx.translate(w/2, y);
             ctx.scale(scale, scale);
             
             // Main Glow
             ctx.shadowColor = 'rgba(255, 200, 50, 0.8)'; // Golden glow
             ctx.shadowBlur = 30 * bassScale;
             ctx.shadowOffsetX = 0;
             ctx.shadowOffsetY = 0;

             // Text Gradient
             const textGrad = ctx.createLinearGradient(0, -30, 0, 30);
             textGrad.addColorStop(0, '#ffffff');
             textGrad.addColorStop(1, '#ffeb3b'); // Fade to yellow
             
             ctx.fillStyle = textGrad;
             ctx.font = '900 56px Inter, system-ui, sans-serif'; // Bold cinematic font
             ctx.fillText(line.text, 0, 0);
             
             // Stroke for readability
             ctx.shadowBlur = 0;
             ctx.lineWidth = 2;
             ctx.strokeStyle = 'rgba(0,0,0,0.5)';
             ctx.strokeText(line.text, 0, 0);
             
             ctx.restore();
        } else {
             // Inactive lines
             ctx.save();
             ctx.translate(w/2, y);
             const dist = Math.abs(offset);
             const opacity = Math.max(0, 0.5 - dist * 0.15);
             const blur = dist * 2;
             
             ctx.filter = `blur(${blur}px)`;
             ctx.fillStyle = `rgba(255, 255, 255, ${opacity})`;
             ctx.font = '700 40px Inter, system-ui, sans-serif';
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