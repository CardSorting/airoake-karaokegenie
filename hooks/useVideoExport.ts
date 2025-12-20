import { useState, useRef, RefObject } from 'react';
import { VisualizerHandle } from '../components/VisualizerCanvas';
import { RecorderState } from '../types';

export const useVideoExport = (
  audioRef: RefObject<HTMLAudioElement | null>,
  visualizerRef: RefObject<VisualizerHandle | null>,
  audioContext: AudioContext | null,
  sourceNodeRef: RefObject<MediaElementAudioSourceNode | null>,
  seek: (time: number) => void
) => {
  const [recorderState, setRecorderState] = useState<RecorderState>(RecorderState.IDLE);
  const [exportError, setExportError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);

  const startExport = async () => {
    if (!audioRef.current || !visualizerRef.current) return;
    setRecorderState(RecorderState.RECORDING);
    setExportError(null);

    try {
      const canvas = visualizerRef.current.getCanvas();
      if (!canvas) throw new Error("Canvas missing");
      
      // Ensure AudioContext is running
      if (audioContext?.state === 'suspended') {
        await audioContext.resume();
      }

      // Create a destination for the recorder
      // We mix the audio into the recorder stream
      const dest = audioContext!.createMediaStreamDestination();
      if (sourceNodeRef.current) {
        sourceNodeRef.current.connect(dest);
      }

      // Capture canvas stream at 30 FPS
      const stream = canvas.captureStream(30);
      const audioTrack = dest.stream.getAudioTracks()[0];
      if (audioTrack) {
        stream.addTrack(audioTrack);
      }

      const recorder = new MediaRecorder(stream, { 
        mimeType: 'video/webm;codecs=vp9',
        videoBitsPerSecond: 5000000 // 5 Mbps for better quality
      });
      
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => { 
        if(e.data.size > 0) chunks.push(e.data); 
      };

      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        
        // Trigger download
        const a = document.createElement('a');
        a.href = url;
        a.download = `DreamBees_KaraokeGenie_${Date.now()}.webm`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        
        setRecorderState(RecorderState.COMPLETED);
        setTimeout(() => setRecorderState(RecorderState.IDLE), 3000);
      };

      mediaRecorderRef.current = recorder;
      
      // Start playback from 0
      seek(0);
      recorder.start();
      audioRef.current.play();

    } catch (err: any) {
      console.error("Export Error:", err);
      setExportError("Export failed: " + err.message);
      setRecorderState(RecorderState.IDLE);
    }
  };

  const cancelExport = () => {
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.stop();
      audioRef.current?.pause();
    }
  };

  return {
    recorderState,
    exportError,
    startExport,
    cancelExport
  };
};
