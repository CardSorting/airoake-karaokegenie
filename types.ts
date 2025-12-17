export type ProcessStatus = 'idle' | 'loading' | 'success' | 'error';
export type AspectRatio = '16:9' | '9:16';
export type AppStep = 'upload' | 'processing' | 'studio' | 'export';

export interface LyricLine {
  time: number;
  text: string;
}

export interface Scene {
  id: string;
  time: number;
  description: string;
  prompt: string;
  imageUrl: string | null;
  status: 'pending' | 'generating' | 'completed' | 'error';
}

export interface ProcessingState {
  lyrics: ProcessStatus;
  storyboard: ProcessStatus;
}

export enum RecorderState {
  IDLE = 'IDLE',
  RECORDING = 'RECORDING',
  PROCESSING = 'PROCESSING',
  COMPLETED = 'COMPLETED',
}

export interface VisualizerState {
  lyrics: LyricLine[];
  scenes: Scene[];
  currentTime: number;
  isPlaying: boolean;
  analyser: AnalyserNode | null;
  aspectRatio: AspectRatio;
}
